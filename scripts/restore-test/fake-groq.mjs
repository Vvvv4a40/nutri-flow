// a stand-in for Groq and for a monitoring service for Test-Restore.ps1: GET /models accepts a key that contains "good",
// a draft request answers with one dish, and GET /__seen tells which keys the requests carried.
// every request under /ping/ is a ping from the backup container; GET /__pings lists them
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 18195);
const seen = [];
const pings = [];

const draft = {
  dishes: [{
    name: "Гречка варёная",
    ingredients: [{ productName: "Гречка варёная", weightInGrams: 200, weightQuality: "exact", removedWeightInGrams: 0, removedWeightQuality: "exact" }],
    finalWeightInGrams: 200, finalWeightQuality: "exact",
    portions: [{ weightInGrams: 200, fractionOfDish: null, weightQuality: "exact" }],
  }],
  clarificationQuestions: [],
};
const estimate = { items: [{ name: "Гречка варёная", known: true, calories: 110, proteinGrams: 4, fatGrams: 1, carbohydratesGrams: 21 }] };
const label = { printedTable: "fake", productName: "Йогурт греческий 2%", basis: "per_100g", calories: 66, proteinGrams: 8.5, fatGrams: 2, carbohydratesGrams: 3.6, clarificationQuestions: [] };

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  let body = "";
  request.on("data", chunk => { body += chunk; });
  request.on("end", () => {
    if (path === "/__seen") return json(response, 200, seen);
    if (path === "/__pings") return json(response, 200, pings);
    if (path.startsWith("/ping/")) {
      pings.push({ path, body });
      return json(response, 200, { ok: true });
    }

    const key = (request.headers.authorization ?? "").replace(/^Bearer /, "");
    seen.push({ path, key });
    if (path.endsWith("/models")) {
      return key.includes("good") ? json(response, 200, { data: [] }) : json(response, 401, { error: { message: "Invalid API Key" } });
    }
    if (path.endsWith("/chat/completions")) {
      const content = body.includes("image_url") ? label : body.includes("nutriflow_nutrition_estimate") ? estimate : draft;
      return json(response, 200, { choices: [{ message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }] });
    }
    json(response, 404, { error: "unknown" });
  });
}).listen(port, () => {
  console.log(`fake groq on ${String(port)}`);
});
