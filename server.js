import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { handleMessage } from "./src/agent.js";
import { createSession, listTickets } from "./src/tools.js";

const PORT = Number(process.env.PORT || 3000);
const sessions = new Map();

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw new Error("Message trop long");
  }
  return JSON.parse(raw || "{}");
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      const html = await readFile(new URL("./public/index.html", import.meta.url));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }

    if (req.method === "POST" && req.url === "/api/chat") {
      const { sessionId, message, voice } = await readBody(req);
      const text = String(message || "").trim().slice(0, 1000);
      if (!text) return sendJson(res, 400, { error: "Message vide" });
      const id = sessionId && sessions.has(sessionId) ? sessionId : randomUUID();
      if (!sessions.has(id)) sessions.set(id, createSession());
      const result = await handleMessage(sessions.get(id), text, { voice: Boolean(voice) });
      console.log(`[${id.slice(0, 8)}] ${voice ? "appel" : "client"}: ${text}`);
      for (const call of result.toolCalls) console.log(`   outil ${call.name}(${JSON.stringify(call.args)})`);
      if (result.guardTriggered) console.log(`   garde-fou de sortie déclenché : ${result.guardTriggered.join(", ")}`);
      if (result.error) console.log(`   erreur IA : ${result.error}`);
      return sendJson(res, 200, { sessionId: id, reply: result.reply, escalated: result.escalated });
    }

    // Vue "conseiller" pour montrer les tickets créés pendant la démo.
    if (req.method === "GET" && req.url === "/api/tickets") {
      return sendJson(res, 200, { tickets: listTickets() });
    }

    sendJson(res, 404, { error: "Introuvable" });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: "Erreur serveur" });
  }
});

server.listen(PORT, () => {
  console.log(`Wasla (prototype La Voie Express) : http://localhost:${PORT}`);
});
