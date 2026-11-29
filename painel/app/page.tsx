/* eslint-disable react-hooks/set-state-in-effect */
"use client";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import styles from "./page.module.css";
import { DOCS_URL, KORELY_URL } from "@/lib/branding";
import packageJson from "../package.json";
import { ThemeControl } from "./theme-control";
type Orientation =
  "landscape" | "portrait" | "landscape-inverted" | "portrait-inverted";
type Purpose = "content" | "queue" | "notice";
type Display = {
  id: string;
  name: string;
  purpose: Purpose;
  draft: { orientation: Orientation; items: unknown[] };
  publication: {
    revision: number;
    items: Array<{ media: { id: string; kind: string } }>;
  } | null;
  playerBinding: { playerId: string; linkedAt: string } | null;
  playerStatus: {
    revision: number | null;
    state: string;
    lastSeenAt: string;
    playbackState?: "playing" | "paused";
  } | null;
  eventChannelConnected?: boolean;
};
type Pairing = {
  code: string;
  playerId: string;
  playerName: string;
  platform: string;
  lastSeenAt: string;
};
const labels: Record<Orientation, string> = {
  landscape: "Horizontal",
  portrait: "Vertical",
  "landscape-inverted": "Horizontal invertida",
  "portrait-inverted": "Vertical invertida",
};
const purposeLabels: Record<Purpose, string> = {
  content: "Conteúdo",
  queue: "Fila / Atendimento",
  notice: "Avisos",
};
function stateOf(d: Display) {
  if (!d.playerBinding) return { label: "Sem dispositivo", tone: "neutral" };
  if (!d.eventChannelConnected) return { label: "Offline", tone: "offline" };
  if (
    d.publication &&
    d.playerStatus?.state === "ready" &&
    d.playerStatus.revision === d.publication.revision
  )
    return { label: "Sincronizada", tone: "success" };
  return { label: "Aguardando sincronização", tone: "waiting" };
}
export default function Home() {
  const router = useRouter();
  const [displays, setDisplays] = useState<Display[]>([]),
    [pairings, setPairings] = useState<Pairing[]>([]),
    [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [createOpen, setCreateOpen] = useState(false),
    [aboutOpen, setAboutOpen] = useState(false);
  const [name, setName] = useState(""),
    [orientation, setOrientation] = useState<Orientation>("landscape"),
    [purpose, setPurpose] = useState<Purpose>("content");
  const [pairing, setPairing] = useState<Pairing | null>(null),
    [pairMode, setPairMode] = useState<"existing" | "new">("existing"),
    [pairDisplay, setPairDisplay] = useState(""),
    [pairName, setPairName] = useState("Nova tela"),
    [pairOrientation, setPairOrientation] = useState<Orientation>("landscape");
  const load = useCallback(async () => {
    try {
      const [d, p] = await Promise.all([
        fetch("/api/displays", { cache: "no-store" }),
        fetch("/api/pairing/pending", { cache: "no-store" }),
      ]);
      if (!d.ok) throw new Error();
      setDisplays(((await d.json()) as { displays: Display[] }).displays);
      if (p.ok)
        setPairings(((await p.json()) as { pairings: Pairing[] }).pairings);
    } catch {
      setMessage("Não foi possível carregar o painel.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [load]);
  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const r = await fetch("/api/displays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, orientation, purpose }),
    });
    const data = (await r.json()) as { error?: string; display?: Display };
    if (r.ok && data.display) {
      router.push(`/displays/${data.display.id}`);
    } else setMessage(data.error ?? "Não foi possível criar a tela.");
    setBusy(false);
  }
  async function claim(replace = false) {
    if (
      !pairing ||
      (pairMode === "existing" && !pairDisplay) ||
      (pairMode === "new" && !pairName.trim())
    )
      return;
    setBusy(true);
    const r = await fetch("/api/pairing/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: pairing.code,
        ...(pairMode === "existing"
          ? { displayId: pairDisplay }
          : { name: pairName, orientation: pairOrientation }),
        replace,
      }),
    });
    const data = (await r.json()) as { error?: string; code?: string };
    if (r.status === 409 && data.code === "DISPLAY_OCCUPIED") {
      if (confirm(`${data.error}\n\nDeseja substituir o dispositivo atual?`)) {
        setBusy(false);
        return void claim(true);
      }
    } else if (!r.ok)
      setMessage(data.error ?? "Não foi possível conectar o dispositivo.");
    else {
      setPairing(null);
      setMessage("Dispositivo conectado com sucesso.");
      await load();
    }
    setBusy(false);
  }
  async function removeDisplay(display: Display) {
    if (
      !confirm(
        `Excluir a tela “${display.name}”?\n\nA configuração, publicação, vínculo e histórico desta tela serão removidos. As mídias da biblioteca serão preservadas.`,
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch(`/api/displays/${display.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(data.error ?? "Não foi possível excluir a tela.");
      }
      setDisplays((current) =>
        current.filter((item) => item.id !== display.id),
      );
      setMessage(`Tela “${display.name}” excluída.`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Não foi possível excluir a tela.",
      );
    } finally {
      setBusy(false);
    }
  }
  const eligible = displays.filter((d) => !d.playerBinding);
  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand}>
          <Image src="/logo.svg" width={36} height={36} alt="" priority />
          <span>Painel Digital</span>
        </Link>
        <nav className={styles.nav}>
          <Link href="/media" className={styles.navLink}>
            Biblioteca
          </Link>
          <button className={styles.navLink} onClick={() => setAboutOpen(true)}>
            Sobre
          </button>
          <ThemeControl className={styles.themeButton} />
        </nav>
      </header>
      <section className={styles.content}>
        <div className={styles.hero}>
          <div>
            <p className={styles.eyebrow}>Visão geral</p>
            <h1>Suas telas</h1>
            <p>Gerencie o que está sendo exibido, sem complicação.</p>
          </div>
          <button
            className={styles.primary}
            onClick={() => setCreateOpen(true)}
          >
            ＋ Nova tela
          </button>
        </div>
        {message && (
          <div className={styles.toast}>
            {message}
            <button onClick={() => setMessage("")}>×</button>
          </div>
        )}
        <section className={styles.nearby}>
          <div className={styles.nearbyTitle}>
            <div>
              <p className={styles.eyebrow}>Rede local</p>
              <h2>Dispositivos próximos</h2>
            </div>
            <button onClick={() => void load()}>Procurar novamente</button>
          </div>
          {pairings.length ? (
            <div className={styles.deviceList}>
              {pairings.map((item) => (
                <article key={item.code}>
                  <span className={styles.deviceIcon}>▣</span>
                  <div>
                    <strong>{item.playerName}</strong>
                    <p>{item.platform} · Encontrado agora</p>
                    <small>
                      Código {item.code.slice(0, 3)} {item.code.slice(3)}
                    </small>
                  </div>
                  <button
                    className={styles.secondary}
                    onClick={() => {
                      setPairing(item);
                      setPairDisplay(eligible[0]?.id ?? displays[0]?.id ?? "");
                    }}
                  >
                    Conectar
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <div className={styles.nearbyEmpty}>
              <p>Nenhum dispositivo encontrado.</p>
              <span>
                Abra o aplicativo em uma TV ou TV Box conectada à mesma rede.
              </span>
            </div>
          )}
        </section>
        {loading ? (
          <div className={styles.loading}>Carregando suas telas…</div>
        ) : !displays.length ? (
          <div className={styles.empty}>
            <div className={styles.emptyScreen} />
            <h2>Sua primeira tela começa aqui</h2>
            <p>Crie uma tela e conecte um dispositivo quando estiver pronto.</p>
            <button
              className={styles.primary}
              onClick={() => setCreateOpen(true)}
            >
              Criar tela
            </button>
          </div>
        ) : (
          <div className={styles.grid}>
            {displays.map((d) => {
              const state = stateOf(d),
                portrait = d.draft.orientation.includes("portrait"),
                first = d.publication?.items[0]?.media;
              return (
                <article className={styles.card} key={d.id}>
                  <Link href={`/displays/${d.id}`} className={styles.cardLink}>
                  <div
                    className={`${styles.preview} ${portrait ? styles.previewPortrait : ""}`}
                    style={
                      first && first.kind !== "video"
                        ? { backgroundImage: `url(/api/media/${first.id})` }
                        : undefined
                    }
                  >
                    {!first && (
                      <span>
                        {d.draft.items.length
                          ? `${d.draft.items.length} itens`
                          : purposeLabels[d.purpose]}
                      </span>
                    )}
                    {first?.kind === "video" && <span>▶ Vídeo</span>}
                  </div>
                  <div className={styles.cardBody}>
                    <div>
                      <h2>{d.name}</h2>
                      <p>{purposeLabels[d.purpose]}</p>
                      <span
                        className={`${styles.status} ${styles[state.tone]}`}
                      >
                        <i />
                        {state.label}
                      </span>
                    </div>
                    <span className={styles.arrow}>›</span>
                  </div>
                  </Link>
                  <button
                    type="button"
                    className={styles.deleteDisplay}
                    disabled={busy}
                    onClick={() => void removeDisplay(d)}
                    aria-label={`Excluir tela ${d.name}`}
                  >
                    Excluir tela
                  </button>
                </article>
              );
            })}
          </div>
        )}
        <footer className={styles.footer}>
          <button onClick={() => setAboutOpen(true)}>
            Desenvolvido pela Korely
          </button>
        </footer>
      </section>
      {createOpen && (
        <div
          className={styles.backdrop}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreateOpen(false);
          }}
        >
          <div className={styles.dialog}>
            <div className={styles.dialogTitle}>
              <div>
                <p className={styles.eyebrow}>Nova tela</p>
                <h2>Como esta tela será usada?</h2>
              </div>
              <button
                className={styles.iconButton}
                onClick={() => setCreateOpen(false)}
                aria-label="Fechar"
              >
                ×
              </button>
            </div>
            <form onSubmit={create}>
              <label>
                Nome
                <input
                  autoFocus
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: Recepção"
                />
              </label>
              <div
                className={styles.segmented}
                role="radiogroup"
                aria-label="Finalidade"
              >
                {Object.entries(purposeLabels).map(([value, label]) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={purpose === value}
                    className={purpose === value ? styles.activeSegment : ""}
                    onClick={() => setPurpose(value as Purpose)}
                    key={value}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label>
                Orientação
                <select
                  value={orientation}
                  onChange={(e) =>
                    setOrientation(e.target.value as Orientation)
                  }
                >
                  {Object.entries(labels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <div className={styles.dialogActions}>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => setCreateOpen(false)}
                >
                  Cancelar
                </button>
                <button
                  className={styles.primary}
                  disabled={busy || !name.trim()}
                >
                  {busy ? "Criando…" : "Criar tela"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {pairing && (
        <div className={styles.backdrop}>
          <div className={styles.dialog}>
            <div className={styles.dialogTitle}>
              <div>
                <p className={styles.eyebrow}>
                  Código {pairing.code.slice(0, 3)} {pairing.code.slice(3)}
                </p>
                <h2>Como deseja usar este dispositivo?</h2>
              </div>
              <button
                className={styles.iconButton}
                onClick={() => setPairing(null)}
              >
                ×
              </button>
            </div>
            <div className={styles.segmented}>
              <button
                className={pairMode === "existing" ? styles.activeSegment : ""}
                onClick={() => setPairMode("existing")}
              >
                Tela existente
              </button>
              <button
                className={pairMode === "new" ? styles.activeSegment : ""}
                onClick={() => setPairMode("new")}
              >
                Nova tela
              </button>
            </div>
            {pairMode === "existing" ? (
              <label>
                Escolha uma tela
                <select
                  value={pairDisplay}
                  onChange={(e) => setPairDisplay(e.target.value)}
                >
                  {eligible.length > 0 && (
                    <optgroup label="Sem dispositivo">
                      {eligible.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {displays.some((d) => d.playerBinding) && (
                    <optgroup label="Já conectadas — exigem substituição">
                      {displays
                        .filter((d) => d.playerBinding)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </label>
            ) : (
              <>
                <label>
                  Nome da nova tela
                  <input
                    value={pairName}
                    maxLength={80}
                    onChange={(e) => setPairName(e.target.value)}
                  />
                </label>
                <label>
                  Orientação inicial
                  <select
                    value={pairOrientation}
                    onChange={(e) =>
                      setPairOrientation(e.target.value as Orientation)
                    }
                  >
                    {Object.entries(labels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className={styles.dialogActions}>
              <button
                className={styles.secondary}
                onClick={() => setPairing(null)}
              >
                Cancelar
              </button>
              <button
                className={styles.primary}
                disabled={busy}
                onClick={() => void claim()}
              >
                {busy
                  ? "Conectando…"
                  : pairMode === "new"
                    ? "Criar e conectar"
                    : "Conectar dispositivo"}
              </button>
            </div>
          </div>
        </div>
      )}
      {aboutOpen && (
        <div
          className={styles.backdrop}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAboutOpen(false);
          }}
        >
          <section
            className={`${styles.dialog} ${styles.about}`}
            aria-labelledby="about-title"
          >
            <div className={styles.dialogTitle}>
              <div>
                <p className={styles.eyebrow}>Institucional</p>
                <h2 id="about-title">Sobre o Painel Digital</h2>
              </div>
              <button
                className={styles.iconButton}
                onClick={() => setAboutOpen(false)}
                aria-label="Fechar"
              >
                ×
              </button>
            </div>
            <Image
              className={styles.aboutProductLogo}
              src="/logo.svg"
              width={64}
              height={64}
              alt="Logo do Painel Digital"
            />
            <h3>Painel Digital</h3>
            <p className={styles.version}>Versão {packageJson.version}</p>
            <div className={styles.aboutSignature}>
              <span>Desenvolvido pela Korely</span>
              <Image src="/korely.png" width={130} height={44} alt="Korely" />
            </div>
            <div className={styles.aboutLinks}>
              <a href={KORELY_URL} target="_blank" rel="noreferrer">
                korely.com.br ↗
              </a>
              <a href={DOCS_URL} target="_blank" rel="noreferrer">
                Documentação para desenvolvedores ↗
              </a>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
