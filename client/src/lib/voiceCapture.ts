import { isAbort } from "../api/errors";
import * as media from "../api/media";
import {
  createSpeechCapture,
  type SpeechCapture,
  type SpeechCaptureOptions,
  type SpeechPhase,
} from "../platform/speechCapture";
import { Emitter } from "../ui/emitter";
import * as voiceText from "./voiceText";

// Each recording keeps its destination across navigation and retries.
type TranscriptTarget = { bindTranscript: () => (text: string) => void };

export type VoiceClock = {
  now: () => number;
  every: (milliseconds: number, tick: () => void) => () => void;
};

const realClock: VoiceClock = {
  now: () => Date.now(),
  every: (milliseconds, tick) => {
    const timer = setInterval(tick, milliseconds);
    return () => {
      clearInterval(timer);
    };
  },
};

// the voice input without its markup (VoiceCapture of the blazor client): the phase of a recording, its seconds, the
// error with a retry. it lives as long as the food input, not its screen: a recording being recognised when the user
// leaves the section still reaches the text, and the microphone is released at once
export class VoiceCapture extends Emitter {
  phase: SpeechPhase = "idle";
  elapsedSeconds = 0;
  error: string | null = null;
  // the last recording, or the words that did not fit, can be tried again without speaking
  canRetry = false;
  // the words of the last recording are in the field
  recognised = false;
  // the limit or the browser ended the recording, not the user
  stoppedByItself = false;
  private audio: Blob | null = null;
  // recognised words the text could not take, for example over the limit; a retry offers them again without a request
  private unplaced: string | null = null;
  private append: ((text: string) => void) | null = null;
  private stopRequested = false;
  private startedAt = 0;
  private stopTicking: (() => void) | null = null;
  private speech: SpeechCapture | null = null;
  private retrying: AbortController | null = null;

  constructor(
    private readonly target: TranscriptTarget,
    private readonly transcribe: (audio: Blob, signal: AbortSignal) => Promise<string> = media.transcribe,
    private readonly createSpeech: (options: SpeechCaptureOptions) => SpeechCapture = createSpeechCapture,
    private readonly clock: VoiceClock = realClock,
  ) {
    super();
  }

  async start(): Promise<void> {
    if (this.phase !== "idle") return;
    this.append = this.target.bindTranscript();
    this.error = null;
    this.canRetry = false;
    this.recognised = false;
    this.stoppedByItself = false;
    this.stopRequested = false;
    this.audio = null;
    this.unplaced = null;
    this.elapsedSeconds = 0;
    this.emit();
    try {
      await this.speechCapture().start();
    } catch {
      // the module reports its own failures through onError; this is anything it did not expect
      this.error = voiceText.startFailed;
      this.emit();
    }
  }

  stop(): void {
    if (this.phase !== "recording") return;
    this.stopRequested = true;
    this.speech?.stop();
  }

  async retry(): Promise<void> {
    if (this.phase !== "idle" || !this.canRetry) return;
    this.error = null;
    this.canRetry = false;
    const words = this.unplaced;
    if (words !== null) {
      this.place(words);
      return;
    }

    const audio = this.audio;
    if (audio === null) return;
    const controller = new AbortController();
    this.retrying = controller;
    this.phase = "transcribing";
    this.emit();
    let text: string;
    try {
      text = await this.send(audio, controller.signal);
    } catch (error) {
      if (this.retrying !== controller) return;
      this.retrying = null;
      this.phase = "idle";
      this.error = error instanceof Error ? error.message : voiceText.notRecognised;
      this.emit();
      return;
    }

    if (this.retrying !== controller) return;
    this.retrying = null;
    this.phase = "idle";
    if (text.trim() === "") this.error = voiceText.notRecognised;
    else this.place(text.trim());
    this.emit();
  }

  // the screen is gone: a recording that has not ended is dropped with the microphone, one being recognised goes on
  leave(): void {
    if (this.phase === "requesting" || this.phase === "recording") this.speech?.cancel();
  }

  dispose(): void {
    this.retrying?.abort();
    this.retrying = null;
    this.speech?.dispose();
    this.speech = null;
    this.ticking(false);
  }

  private speechCapture(): SpeechCapture {
    this.speech ??= this.createSpeech({
      transcribe: (audio, signal) => this.send(audio, signal),
      onTranscript: text => {
        this.place(text);
      },
      onStateChange: phase => {
        this.changePhase(phase);
      },
      onError: message => {
        this.error = message;
        this.emit();
      },
    });
    return this.speech;
  }

  // the audio is kept before it is sent, so a failed request is repeated instead of speaking again
  private async send(audio: Blob, signal: AbortSignal): Promise<string> {
    this.audio = audio;
    try {
      return await this.transcribe(audio, signal);
    } catch (error) {
      if (isAbort(error)) throw error;
      const failure = voiceText.failure(error);
      this.canRetry = failure.canRetry;
      throw new Error(failure.message, { cause: error });
    }
  }

  private place(text: string): void {
    try {
      if (this.append === null) throw new Error(voiceText.notRecognised);
      this.append(text);
      this.unplaced = null;
      this.recognised = true;
    } catch (error) {
      this.unplaced = text;
      this.error = error instanceof Error ? error.message : voiceText.notRecognised;
      this.canRetry = true;
    }

    this.emit();
  }

  private changePhase(phase: SpeechPhase): void {
    if (phase === "recording") {
      this.startedAt = this.clock.now();
      this.elapsedSeconds = 0;
      this.ticking(true);
    } else if (this.phase === "recording") {
      this.elapsedSeconds = this.seconds();
      this.ticking(false);
      this.stoppedByItself = phase === "transcribing" && !this.stopRequested;
    }

    this.phase = phase;
    this.emit();
  }

  private ticking(on: boolean): void {
    this.stopTicking?.();
    this.stopTicking = on
      ? this.clock.every(1000, () => {
          this.elapsedSeconds = this.seconds();
          this.emit();
        })
      : null;
  }

  private seconds(): number {
    return Math.min(Math.floor((this.clock.now() - this.startedAt) / 1000), voiceText.maximumSeconds);
  }
}
