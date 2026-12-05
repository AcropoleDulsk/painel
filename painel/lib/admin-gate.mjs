// Senha do painel. Fica na frente de todas as telas e rotas de administração (criar, alterar,
// excluir e publicar telas, biblioteca, fila, pareamento). O Player continua entrando só com o
// bindingToken nas rotas dele, sem senha.
//
// - No próprio computador do painel (http://localhost:3000) não pede senha.
// - De qualquer outro aparelho da rede pede a senha.
// - A senha vem de PAINEL_SENHA ou é criada no primeiro início e guardada em storage/senha-do-painel.txt.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PUBLICAS = [
  /^\/api\/discovery\/?$/,
  /^\/api\/pairing\/request\/?$/,
  /^\/api\/pairing\/status\/[^/]+\/?$/,
  /^\/api\/player\/v1\//,
  /^\/_next\/static\//,
  /^\/favicon\.ico$/,
  /^\/logo\.svg$/,
];
const COOKIE = "painel_sessao";
const DOZE_HORAS = 12 * 60 * 60 * 1000;

function senhaDoPainel() {
  if (process.env.PAINEL_SENHA && process.env.PAINEL_SENHA.length >= 6) return { senha: process.env.PAINEL_SENHA, arquivo: null };
  const dir = process.env.PAINEL_STORAGE_DIR ? path.resolve(process.env.PAINEL_STORAGE_DIR) : path.join(process.cwd(), "storage");
  const arquivo = path.join(dir, "senha-do-painel.txt");
  try {
    const salva = fs.readFileSync(arquivo, "utf8").trim();
    if (salva.length >= 6) return { senha: salva, arquivo };
  } catch {}
  const nova = crypto.randomBytes(9).toString("base64url");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(arquivo, nova + "\n", { mode: 0o600 });
  return { senha: nova, arquivo };
}

const ehLocal = (req) => {
  // Atrás de proxy (nginx, Caddy, túnel) todo pedido parece local: aí sempre pede senha.
  if (req.headers["x-forwarded-for"] || req.headers["forwarded"] || req.headers["x-real-ip"]) return false;
  const ip = String(req.socket.remoteAddress || "");
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
};

const lerCookie = (req, nome) => {
  for (const parte of String(req.headers.cookie || "").split(";")) {
    const [k, ...v] = parte.trim().split("=");
    if (k === nome) return decodeURIComponent(v.join("="));
  }
  return "";
};

const iguais = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

const telaDeLogin = (erro = "") => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Painel · entrar</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#f2f2f2;font:16px/1.5 system-ui,sans-serif}
form{width:min(340px,90vw);display:grid;gap:12px}h1{font-size:1.4rem;margin:0}p{margin:0;opacity:.7;font-size:.9rem}
input{padding:12px 14px;border-radius:10px;border:1px solid #333;background:#181b22;color:inherit;font:inherit}
button{padding:12px;border:0;border-radius:10px;background:#f2f2f2;color:#0f1115;font:inherit;font-weight:700;cursor:pointer}.e{color:#ff8a7a;opacity:1}</style></head>
<body><form method="post" action="/__painel/entrar"><h1>Painel</h1><p>Digite a senha do painel. Ela aparece na janela do servidor e no arquivo storage/senha-do-painel.txt.</p>
${erro ? `<p class="e">${erro}</p>` : ""}<input type="password" name="senha" autocomplete="current-password" autofocus required aria-label="Senha"><button>Entrar</button></form></body></html>`;

export function criarPortao() {
  const { senha, arquivo } = senhaDoPainel();
  const sessoes = new Map();
  const tentativas = new Map();

  const aviso = () =>
    console.info(
      `\n  Senha do painel (para abrir de outro aparelho): ${process.env.PAINEL_SENHA ? "a de PAINEL_SENHA" : senha}` +
        (arquivo ? `\n  Guardada em ${arquivo}. Para trocar, apague o arquivo ou use PAINEL_SENHA.` : "") +
        "\n  Neste computador (localhost) não pede senha.\n",
    );

  function portao(req, res) {
    const url = new URL(req.url || "/", "http://x");
    if (url.pathname === "/__painel/entrar" && req.method === "POST") {
      const ip = String(req.socket.remoteAddress || "");
      const t = tentativas.get(ip) || { n: 0, desde: Date.now() };
      if (Date.now() - t.desde > 15 * 60 * 1000) Object.assign(t, { n: 0, desde: Date.now() });
      if (t.n >= 10) {
        res.writeHead(429, { "Content-Type": "text/html; charset=utf-8" });
        res.end(telaDeLogin("Muitas tentativas. Espere 15 minutos."));
        return true;
      }
      let corpo = "";
      req.on("data", (c) => {
        corpo += c;
        if (corpo.length > 4096) req.destroy();
      });
      req.on("end", () => {
        const dada = new URLSearchParams(corpo).get("senha") || "";
        if (!iguais(dada, senha)) {
          t.n++;
          tentativas.set(ip, t);
          res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
          res.end(telaDeLogin("Senha errada."));
          return;
        }
        tentativas.delete(ip);
        const token = crypto.randomBytes(32).toString("base64url");
        sessoes.set(token, Date.now() + DOZE_HORAS);
        res.writeHead(303, {
          Location: "/",
          "Set-Cookie": `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DOZE_HORAS / 1000}`,
        });
        res.end();
      });
      return true;
    }
    if (url.pathname === "/__painel/sair") {
      sessoes.delete(lerCookie(req, COOKIE));
      res.writeHead(303, { Location: "/", "Set-Cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      res.end();
      return true;
    }
    if (PUBLICAS.some((r) => r.test(url.pathname)) || ehLocal(req)) return false;
    const token = lerCookie(req, COOKIE);
    const validade = token && sessoes.get(token);
    if (validade && validade > Date.now()) return false;
    if (token) sessoes.delete(token);
    if (url.pathname.startsWith("/api/")) {
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Entre com a senha do painel." }));
    } else {
      res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
      res.end(telaDeLogin());
    }
    return true;
  }

  return { portao, aviso };
}
