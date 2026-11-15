using System.Security.Cryptography;
using System.Text.Json;
using NutriFlow.Api.Contracts;
using NutriFlow.Domain;
using NutriFlow.Infrastructure;

namespace NutriFlow.Api.Services;

public sealed class MealSessionService
{
    private const int MaximumMessageCount = 50;
    private const int MaximumMessageLength = 4000;
    private const int MaximumTotalMessageLength = 20_000;

    private readonly IMealParser _parser;
    private readonly MealPreviewBuilder _previewBuilder;
    private readonly MealSessionStore _sessionStore;
    private readonly DailyDiaryStore _diaryStore;
    private readonly SavedDishStore _savedDishStore;

    public MealSessionService(
        IMealParser parser,
        MealPreviewBuilder previewBuilder,
        MealSessionStore sessionStore,
        DailyDiaryStore diaryStore,
        SavedDishStore savedDishStore)
    {
        ArgumentNullException.ThrowIfNull(parser);
        ArgumentNullException.ThrowIfNull(previewBuilder);
        ArgumentNullException.ThrowIfNull(sessionStore);
        ArgumentNullException.ThrowIfNull(diaryStore);
        ArgumentNullException.ThrowIfNull(savedDishStore);

        _parser = parser;
        _previewBuilder = previewBuilder;
        _sessionStore = sessionStore;
        _diaryStore = diaryStore;
        _savedDishStore = savedDishStore;
    }

    public async Task<MealSessionCreationResult> CreateAsync(
        IReadOnlyList<string?>? messages,
        DateOnly mealDate,
        CancellationToken cancellationToken = default,
        Guid? idempotencyKey = null,
        MealSessionPurpose purpose = MealSessionPurpose.Diary,
        string? requestIdentity = null)
    {
        if (!Enum.IsDefined(purpose))
        {
            throw new ArgumentOutOfRangeException(nameof(purpose));
        }

        IReadOnlyList<string> validatedMessages = ValidateMessages(messages);
        string? originalRequestHash = null;

        if (idempotencyKey is not null)
        {
            if (idempotencyKey == Guid.Empty)
            {
                throw new ArgumentException(
                    "The idempotency key cannot be empty.",
                    nameof(idempotencyKey));
            }

            originalRequestHash = ComputeOriginalRequestHash(
                validatedMessages,
                mealDate,
                purpose,
                requestIdentity);
            StoredMealSession? existing =
                await _sessionStore.FindByIdempotencyKeyAsync(
                    idempotencyKey.Value,
                    cancellationToken);

            if (existing is not null)
            {
                return await ReuseSessionAsync(
                    existing,
                    originalRequestHash,
                    cancellationToken);
            }
        }

        MealDraft draft = await ParseAsync(validatedMessages, cancellationToken, purpose);
        MealEvaluation evaluation = await _previewBuilder.EvaluateAsync(draft, validatedMessages, cancellationToken, purpose);
        if (idempotencyKey is not null)
        {
            (StoredMealSession session, bool created) =
                await _sessionStore.CreateWithIdempotencyKeyAsync(
                    validatedMessages,
                    draft,
                    evaluation.PreviewJson,
                    evaluation.PreviewToken,
                    evaluation.Status,
                    mealDate,
                    idempotencyKey.Value,
                    originalRequestHash!,
                    cancellationToken,
                    purpose);

            return created
                ? new MealSessionCreationResult(
                    MapSession(session, evaluation.Document, evaluation.Status),
                    Created: true)
                : await ReuseSessionAsync(
                    session,
                    originalRequestHash!,
                    cancellationToken);
        }

        StoredMealSession newSession = await _sessionStore.CreateAsync(
            validatedMessages,
            draft,
            evaluation.PreviewJson,
            evaluation.PreviewToken,
            evaluation.Status,
            mealDate,
            cancellationToken,
            purpose);

        return new MealSessionCreationResult(
            MapSession(newSession, evaluation.Document, evaluation.Status),
            Created: true);
    }

    private async Task<MealSessionCreationResult> ReuseSessionAsync(
        StoredMealSession existing,
        string originalRequestHash,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(
                existing.OriginalRequestHash,
                originalRequestHash,
                StringComparison.Ordinal))
        {
            throw new MealSessionConflictException(
                "The idempotency key was already used for different messages, meal date, or purpose.");
        }

        MealSessionResponse response = await FindAsync(
            existing.Id,
            cancellationToken) ?? throw new InvalidDataException(
                "The existing meal session could not be loaded.");

        return new MealSessionCreationResult(response, Created: false);
    }

    // a manual request also names what was picked: the messages carry only names, and namesakes must not share a key
    private static string ComputeOriginalRequestHash(
        IReadOnlyList<string> messages,
        DateOnly mealDate,
        MealSessionPurpose purpose,
        string? requestIdentity)
    {
        object request = requestIdentity is not null
            ? new { Messages = messages, MealDate = mealDate, Purpose = purpose, Request = requestIdentity }
            : purpose == MealSessionPurpose.Diary
                ? new { Messages = messages, MealDate = mealDate }
                : new { Messages = messages, MealDate = mealDate, Purpose = purpose };
        byte[] requestBytes = JsonSerializer.SerializeToUtf8Bytes(
            request,
            MealSessionJson.Options);

        return Convert.ToHexString(SHA256.HashData(requestBytes));
    }

    public async Task<MealSessionResponse?> FindAsync(
        Guid id,
        CancellationToken cancellationToken = default)
    {
        StoredMealSession? session = await _sessionStore.FindAsync(
            id,
            cancellationToken);

        if (session is null)
        {
            return null;
        }

        if (session.Status == MealSessionStatus.Confirmed)
        {
            return MapSession(
                session,
                MealPreviewDocument.Parse(session.PreviewJson),
                MealSessionStatus.Confirmed);
        }

        MealEvaluation evaluation = await _previewBuilder.EvaluateAsync(
            session.Draft,
            session.Messages,
            cancellationToken,
            session.Purpose);

        if (session.Status != evaluation.Status ||
            !string.Equals(
                session.PreviewToken,
                evaluation.PreviewToken,
                StringComparison.Ordinal))
        {
            try
            {
                session = await _sessionStore.UpdatePreviewAsync(
                    id,
                    session.PreviewToken,
                    evaluation.PreviewJson,
                    evaluation.PreviewToken,
                    evaluation.Status,
                    cancellationToken);
            }
            catch (MealSessionConflictException)
            {
                StoredMealSession? latest = await _sessionStore.FindAsync(
                    id,
                    cancellationToken);

                return latest is null
                    ? null
                    : MapSession(
                        latest,
                        MealPreviewDocument.Parse(latest.PreviewJson),
                        latest.Status);
            }
        }

        return MapSession(session, MealPreviewDocument.Parse(session.PreviewJson), session.Status);
    }

    public async Task<MealSessionResponse?> AddMessageAsync(
        Guid id,
        string? message,
        CancellationToken cancellationToken = default,
        Guid? idempotencyKey = null)
    {
        StoredMealSession? existing = await _sessionStore.FindAsync(
            id,
            cancellationToken);

        if (existing is null)
        {
            return null;
        }

        string? messageRequestHash = null;

        if (idempotencyKey is not null)
        {
            if (idempotencyKey == Guid.Empty)
            {
                throw new ArgumentException(
                    "The idempotency key cannot be empty.",
                    nameof(idempotencyKey));
            }

            messageRequestHash = Convert.ToHexString(SHA256.HashData(
                JsonSerializer.SerializeToUtf8Bytes(message, MealSessionJson.Options)));

            if (existing.MessageRequestHashes.TryGetValue(
                    idempotencyKey.Value,
                    out string? originalHash))
            {
                return await ReuseMessageAsync(
                    existing,
                    originalHash,
                    messageRequestHash,
                    cancellationToken);
            }
        }

        if (existing.Status == MealSessionStatus.Confirmed)
        {
            throw new InvalidOperationException(
                "A confirmed meal session cannot receive new messages.");
        }

        List<string?> messages = existing.Messages
            .Cast<string?>()
            .Append(message)
            .ToList();
        IReadOnlyList<string> validatedMessages = ValidateMessages(messages);
        MealDraft draft = await ParseAsync(validatedMessages, cancellationToken, existing.Purpose);
        MealEvaluation evaluation = await _previewBuilder.EvaluateAsync(draft, validatedMessages, cancellationToken, existing.Purpose);
        IReadOnlyDictionary<Guid, string>? updatedHashes = null;

        if (idempotencyKey is not null)
        {
            Dictionary<Guid, string> hashes = new(existing.MessageRequestHashes)
            {
                [idempotencyKey.Value] = messageRequestHash!
            };
            updatedHashes = hashes;
        }

        StoredMealSession session;

        try
        {
            session = await _sessionStore.ReplaceDraftAsync(
                id,
                existing.PreviewToken,
                validatedMessages,
                draft,
                evaluation.PreviewJson,
                evaluation.PreviewToken,
                evaluation.Status,
                cancellationToken,
                updatedHashes);
        }
        catch (MealSessionConflictException) when (idempotencyKey is not null)
        {
            StoredMealSession? latest = await _sessionStore.FindAsync(
                id,
                cancellationToken);

            if (latest is not null && latest.MessageRequestHashes.TryGetValue(
                    idempotencyKey.Value,
                    out string? originalHash))
            {
                return await ReuseMessageAsync(
                    latest,
                    originalHash,
                    messageRequestHash!,
                    cancellationToken);
            }

            throw;
        }

        return MapSession(session, MealPreviewDocument.Parse(session.PreviewJson), session.Status);
    }

    // a change made without the parser; the note joins the messages, so the next parse of all messages keeps the change
    public async Task<MealSessionResponse?> ChangeDraftAsync(
        Guid id,
        Func<MealDraft, MealDraft> change,
        Func<MealDraft, string> describe,
        CancellationToken cancellationToken = default,
        string? expectedPreviewToken = null)
    {
        ArgumentNullException.ThrowIfNull(change);
        ArgumentNullException.ThrowIfNull(describe);
        StoredMealSession? existing = await _sessionStore.FindAsync(id, cancellationToken);

        if (existing is null)
        {
            return null;
        }

        if (existing.Status == MealSessionStatus.Confirmed)
        {
            throw new InvalidOperationException(
                "A confirmed meal session cannot be changed.");
        }

        // a line is chosen by its index, which means another line once the calculation has changed
        if (expectedPreviewToken is not null &&
            !string.Equals(existing.PreviewToken, expectedPreviewToken, StringComparison.Ordinal))
        {
            throw new MealSessionConflictException(
                "The meal session changed. Review the current calculation before changing it.");
        }

        MealDraft draft = change(existing.Draft);
        IReadOnlyList<string> messages = ValidateMessages(
            existing.Messages.Cast<string?>().Append(describe(existing.Draft)).ToList());
        MealEvaluation evaluation = await _previewBuilder.EvaluateAsync(draft, messages, cancellationToken, existing.Purpose);
        StoredMealSession session = await _sessionStore.ReplaceDraftAsync(
            id,
            existing.PreviewToken,
            messages,
            draft,
            evaluation.PreviewJson,
            evaluation.PreviewToken,
            evaluation.Status,
            cancellationToken,
            null);

        return MapSession(session, MealPreviewDocument.Parse(session.PreviewJson), session.Status);
    }

    private async Task<MealSessionResponse> ReuseMessageAsync(
        StoredMealSession session,
        string originalHash,
        string messageRequestHash,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(originalHash, messageRequestHash, StringComparison.Ordinal))
        {
            throw new MealSessionConflictException(
                "The idempotency key was already used for a different message.");
        }

        return await FindAsync(session.Id, cancellationToken) ??
               throw new InvalidDataException(
                   "The existing meal session could not be loaded.");
    }

    public async Task<MealConfirmationOutcome?> ConfirmAsync(
        Guid id,
        string? previewToken,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(previewToken);
        StoredMealSession? session = await _sessionStore.FindAsync(id, cancellationToken);

        if (session is null)
        {
            return null;
        }

        if (!string.Equals(session.PreviewToken, previewToken, StringComparison.Ordinal))
        {
            return new MealConfirmationOutcome(
                MealConfirmationOutcomeKind.StalePreview,
                MapSession(session, MealPreviewDocument.Parse(session.PreviewJson), session.Status),
                Array.Empty<StoredMealEntry>());
        }

        if (session.Status == MealSessionStatus.Confirmed)
        {
            return await ReadConfirmationAsync(
                MealConfirmationOutcomeKind.AlreadyConfirmed, session, cancellationToken);
        }

        MealEvaluation evaluation = await _previewBuilder.EvaluateAsync(
            session.Draft, session.Messages, cancellationToken, session.Purpose);

        if (session.Status != evaluation.Status ||
            !string.Equals(session.PreviewToken, evaluation.PreviewToken, StringComparison.Ordinal))
        {
            try
            {
                session = await _sessionStore.UpdatePreviewAsync(
                    id, session.PreviewToken, evaluation.PreviewJson, evaluation.PreviewToken,
                    evaluation.Status, cancellationToken);
            }
            catch (MealSessionConflictException)
            {
                StoredMealSession latest = await _sessionStore.FindAsync(id, cancellationToken) ?? session;
                return await ReadConfirmationAsync(
                    latest.Status == MealSessionStatus.Confirmed
                        ? MealConfirmationOutcomeKind.AlreadyConfirmed
                        : MealConfirmationOutcomeKind.StalePreview,
                    latest, cancellationToken);
            }

            return await ReadConfirmationAsync(
                MealConfirmationOutcomeKind.StalePreview, session, cancellationToken);
        }

        if (evaluation.Status != MealSessionStatus.ReadyForConfirmation)
        {
            return new MealConfirmationOutcome(
                MealConfirmationOutcomeKind.NotReady,
                MapSession(session, evaluation.Document, session.Status),
                Array.Empty<StoredMealEntry>());
        }

        MealSessionConfirmationResult result;

        if (session.Purpose == MealSessionPurpose.CreateDish)
        {
            DishPreviewResponse dish = evaluation.Document.Dishes.Single();
            NutritionResponse nutrition = dish.NutritionPer100Grams!;
            result = await _savedDishStore.ConfirmSessionAsync(
                id, previewToken, dish.Name, dish.FinalWeightInGrams!.Value,
                new NutritionValues(nutrition.Calories, nutrition.ProteinGrams,
                    nutrition.FatGrams, nutrition.CarbohydratesGrams),
                Enum.Parse<DataQuality>(dish.NutritionPer100GramsQuality!), cancellationToken);
        }
        else
        {
            result = await _diaryStore.ConfirmSessionAsync(
                id, previewToken, evaluation.Entries, cancellationToken);
        }

        if (result == MealSessionConfirmationResult.Confirmed)
        {
            await _previewBuilder.MarkUsedAsync(evaluation.Document, cancellationToken);
        }

        StoredMealSession latestSession = await _sessionStore.FindAsync(id, cancellationToken)
            ?? throw new InvalidDataException("The confirmed meal session could not be loaded.");
        MealConfirmationOutcomeKind kind = result switch
        {
            MealSessionConfirmationResult.Confirmed => MealConfirmationOutcomeKind.Confirmed,
            MealSessionConfirmationResult.AlreadyConfirmed => MealConfirmationOutcomeKind.AlreadyConfirmed,
            MealSessionConfirmationResult.StalePreview => MealConfirmationOutcomeKind.StalePreview,
            _ => MealConfirmationOutcomeKind.NotReady
        };

        return await ReadConfirmationAsync(kind, latestSession, cancellationToken);
    }

    private async Task<MealConfirmationOutcome> ReadConfirmationAsync(
        MealConfirmationOutcomeKind kind,
        StoredMealSession session,
        CancellationToken cancellationToken)
    {
        bool hasResult = kind is MealConfirmationOutcomeKind.Confirmed or MealConfirmationOutcomeKind.AlreadyConfirmed;
        IReadOnlyList<StoredMealEntry> entries = hasResult && session.Purpose == MealSessionPurpose.Diary
            ? await _diaryStore.GetStoredSessionEntriesAsync(session.Id, cancellationToken)
            : Array.Empty<StoredMealEntry>();
        StoredSavedDish? savedDish = hasResult && session.Purpose == MealSessionPurpose.CreateDish
            ? await _savedDishStore.FindBySessionIdAsync(session.Id, cancellationToken)
                ?? throw new InvalidDataException("The saved dish for this session is missing.")
            : null;

        return new MealConfirmationOutcome(
            kind, MapSession(session, MealPreviewDocument.Parse(session.PreviewJson), session.Status),
            entries, savedDish);
    }

    private async Task<MealDraft> ParseAsync(
        IReadOnlyList<string> messages,
        CancellationToken cancellationToken,
        MealSessionPurpose purpose)
    {
        IReadOnlyList<string> savedNames = await _savedDishStore.GetNamesAsync(cancellationToken);
        CaptureSession captureSession = new(purpose, savedNames);

        foreach (string message in messages)
        {
            captureSession.AddEvent(new InputEvent(message));
        }

        captureSession.FinishCollecting();

        try
        {
            return await _parser.ParseAsync(captureSession, cancellationToken);
        }
        catch (InvalidDataException exception)
        {
            throw new MealParserResponseException(exception);
        }
    }

    private static IReadOnlyList<string> ValidateMessages(
        IReadOnlyList<string?>? messages)
    {
        if (messages is null || messages.Count == 0)
        {
            throw new ArgumentException(
                "At least one captured message is required.",
                nameof(messages));
        }

        if (messages.Count > MaximumMessageCount)
        {
            throw new ArgumentException(
                $"A meal session cannot contain more than {MaximumMessageCount} messages.",
                nameof(messages));
        }

        int totalLength = 0;
        List<string> validated = new List<string>(messages.Count);

        foreach (string? message in messages)
        {
            if (string.IsNullOrWhiteSpace(message))
            {
                throw new ArgumentException(
                    "Messages cannot be null, empty, or whitespace-only.",
                    nameof(messages));
            }

            if (message.Length > MaximumMessageLength)
            {
                throw new ArgumentException(
                    $"A single message cannot exceed {MaximumMessageLength} characters.",
                    nameof(messages));
            }

            totalLength += message.Length;

            if (totalLength > MaximumTotalMessageLength)
            {
                throw new ArgumentException(
                    $"Captured messages cannot exceed {MaximumTotalMessageLength} characters in total.",
                    nameof(messages));
            }

            validated.Add(message);
        }

        return validated.AsReadOnly();
    }

    private static MealSessionResponse MapSession(
        StoredMealSession session,
        MealPreviewDocument document,
        MealSessionStatus status)
    {
        return new MealSessionResponse(
            session.Id,
            status.ToString(),
            session.MealDate,
            session.Messages,
            session.PreviewToken,
            status == MealSessionStatus.ReadyForConfirmation,
            document.ClarificationQuestions,
            document.Issues,
            document.Dishes,
            session.Purpose.ToString());
    }
}

public sealed record MealSessionCreationResult(
    MealSessionResponse Session,
    bool Created);

public sealed record MealConfirmationOutcome(
    MealConfirmationOutcomeKind Kind,
    MealSessionResponse Session,
    IReadOnlyList<StoredMealEntry> Entries,
    StoredSavedDish? SavedDish = null);

public enum MealConfirmationOutcomeKind
{
    Confirmed = 0,
    AlreadyConfirmed = 1,
    NotReady = 2,
    StalePreview = 3
}
