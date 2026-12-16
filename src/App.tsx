import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Anchor,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare,
  Circle,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  List,
  LogOut,
  Mail,
  Palette,
  Pause,
  Play,
  Plus,
  Printer,
  RotateCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Upload,
  Waves,
  X
} from "lucide-react";
import { generatePaper } from "./lib/paperEngine";
import { parseCsv, parseGmailText, parseIcs, rescheduleFromCurriculum } from "./lib/plan";
import { formatDay, formatTime, isValidDate, monthMatrix, pad, reminderCopy, sameDay, toInputDate, uid } from "./lib/dates";
import {
  UNIVERSAL_CRAWLER_SCRIPT,
  rankAndEnrichWebTasks,
  rateAcademicDifficultyAndGrade,
  type RankedAcademicTask
} from "./lib/webCrawler";
import {
  LMS_OPTIONS,
  STUDY_PASSAGES,
  THEMES,
  type Credential,
  type Pattern,
  type Task,
  type ThemeId,
  type User,
  type Workspace
} from "./types";

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const emptyWorkspace = (): Workspace => ({
  tasks: [],
  curriculum: { notes: "", subjects: [], exams: [] },
  lms: { provider: "classroom", portalUrl: "https://classroom.google.com" },
  files: [],
  papers: [],
  crawlPermissions: [
    "classroom.google.com",
    "web.toddleapp.com",
    "canvas.instructure.com",
    "managebac.com",
    "mail.google.com",
    "google.com"
  ],
  uiDensity: "spacious",
  uiAmbiance: "cosmic"
});

async function fileToBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function api() {
  if (!window.meredian) {
    throw new Error("Meredian desktop bridge is unavailable. Open this app through the Windows executable.");
  }
  return window.meredian;
}

function playFocusChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.3);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 1.2);
  } catch {
    /* audio context unavailable */
  }
}

function CompassMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-label="Meredian logo">
      <path
        d="M19.5 4.5L4.5 11.5L12.2 11.8L13.8 19.5L19.5 4.5Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AmbientBackdrop() {
  return (
    <div className="ambient-layer" aria-hidden="true">
      <div className="ambient-orb orb-1" />
      <div className="ambient-orb orb-2" />
      <svg className="ambient-meridian top-right" viewBox="0 0 400 400" fill="none">
        <circle cx="200" cy="200" r="185" stroke="currentColor" strokeWidth="1" strokeDasharray="4 8" />
        <circle cx="200" cy="200" r="140" stroke="currentColor" strokeWidth="1" />
        <circle cx="200" cy="200" r="92" stroke="currentColor" strokeWidth="1" strokeDasharray="2 6" />
        <path d="M200 10v380M10 200h380" stroke="currentColor" strokeWidth="0.8" />
        <path d="M65 65l270 270M335 65L65 335" stroke="currentColor" strokeWidth="0.6" strokeDasharray="3 6" />
      </svg>
      <svg className="ambient-meridian bottom-left" viewBox="0 0 400 400" fill="none">
        <circle cx="200" cy="200" r="175" stroke="currentColor" strokeWidth="1" />
        <circle cx="200" cy="200" r="120" stroke="currentColor" strokeWidth="1" strokeDasharray="6 6" />
        <path d="M200 20v360M20 200h360" stroke="currentColor" strokeWidth="0.8" />
      </svg>
    </div>
  );
}

function sanitizeWorkspace(raw: Workspace): Workspace {
  if (!raw || !Array.isArray(raw.tasks)) return raw;
  const cleanedTasks = raw.tasks
    .filter((t) => {
      if (!t.title) return false;
      const l = t.title.toLowerCase();
      if (l.includes("you have no upcoming tasks")) return false;
      if (/no due date\s*\(\d+\)/i.test(l)) return false;
      if (l.includes("see what’s next") || l.includes("see what's next")) return false;
      return true;
    })
    .map((t) => {
      let title = t.title.trim().replace(/^[-*•\d.)\s]+/, "");
      title = title.replace(/^([a-zA-Z]{2,8})([a-zA-Z]{2,8})\b/, (m, p1, p2) => {
        return p1.toLowerCase() === p2.toLowerCase() ? p2 : m;
      });
      title = title.replace(/^([a-zA-Z]{2,8})\s+([a-zA-Z]{2,8})\b/, (m, p1, p2) => {
        return p1.toLowerCase() === p2.toLowerCase() ? p2 : m;
      });

      let subject = t.subject ? t.subject.trim() : "General";
      if (/^(ib|my)$/i.test(subject)) {
        subject = "IB MYP";
      }

      let noDueDate = Boolean(t.noDueDate);
      let due = t.due || "";
      if (
        !due ||
        /no due date|undated|no deadline|invalid/i.test(due) ||
        (t.notes && /no due date/i.test(t.notes))
      ) {
        noDueDate = true;
        due = "";
      }

      return {
        ...t,
        title,
        subject,
        due,
        noDueDate
      };
    });

  return {
    ...raw,
    tasks: cleanedTasks
  };
}

export default function App() {
  const isFocusWidget = new URLSearchParams(window.location.search).get("focusWidget") === "1";
  const [boot, setBoot] = useState(!isFocusWidget);
  const [user, setUser] = useState<User | null>(null);
  const [showTutorial, setShowTutorial] = useState(false);
  const [theme, setTheme] = useState<ThemeId>("abyss-current");
  const [openAtLogin, setOpenAtLogin] = useState(true);
  const [workspace, setWorkspace] = useState<Workspace>(emptyWorkspace());
  const [page, setPage] = useState("helm");
  const [notice, setNotice] = useState("");
  const [autoCrawlEnabled, setAutoCrawlEnabled] = useState(false);
  const [autoCrawlUrl, setAutoCrawlUrl] = useState("");
  const [autoCrawlLastRun, setAutoCrawlLastRun] = useState<number | null>(null);
  const [autoCrawlStatus, setAutoCrawlStatus] = useState("");
  const [autoCrawling, setAutoCrawling] = useState(false);

  const userRef = useRef<User | null>(null);
  const workspaceRef = useRef<Workspace>(workspace);
  const autoCrawlUrlRef = useRef<string>(autoCrawlUrl);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);
  useEffect(() => {
    autoCrawlUrlRef.current = autoCrawlUrl;
  }, [autoCrawlUrl]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.density = workspace.uiDensity || "spacious";
    document.documentElement.dataset.ambiance = workspace.uiAmbiance || "cosmic";
  }, [workspace.uiDensity, workspace.uiAmbiance]);

  useEffect(() => {
    const t = setTimeout(() => setBoot(false), 900);
    (async () => {
      try {
        const settings = await api().invoke("settings:get");
        if (settings?.theme && THEMES.some((t) => t.id === settings.theme)) setTheme(settings.theme);
        setOpenAtLogin(settings?.openAtLogin !== false);
        setAutoCrawlEnabled(Boolean(settings?.autoCrawlEnabled));
        setAutoCrawlUrl(settings?.autoCrawlUrl || "");
        setAutoCrawlLastRun(settings?.autoCrawlLastRun || null);
        setAutoCrawlStatus(settings?.autoCrawlLastStatus || "");
        const session = await api().invoke("auth:session");
        if (session) {
          setUser(session);
          const rawWs = (await api().invoke("workspace:get")) || emptyWorkspace();
          const cleanWs = sanitizeWorkspace(rawWs);
          setWorkspace(cleanWs);
          if (JSON.stringify(rawWs.tasks) !== JSON.stringify(cleanWs.tasks)) {
            api().invoke("workspace:set", cleanWs).catch(() => {});
          }
        } else {
          const seen = Boolean(settings?.tutorialSeen) || localStorage.getItem("meridian_tutorial_seen") === "1";
          if (!seen) setShowTutorial(true);
        }
      } catch {
        if (localStorage.getItem("meridian_tutorial_seen") !== "1") {
          setShowTutorial(true);
        }
      }
    })();
    return () => clearTimeout(t);
  }, []);

  async function runAutoCrawl(targetUrlOverride?: string) {
    const activeUser = userRef.current;
    const currentWs = workspaceRef.current;
    const rawTarget = (targetUrlOverride || autoCrawlUrlRef.current || currentWs.lms.portalUrl || "").trim();
    if (!activeUser || !rawTarget) return;
    const targetUrl = rawTarget.startsWith("http") ? rawTarget : `https://${rawTarget}`;
    setAutoCrawling(true);
    try {
      const result = await api().invoke("crawl:background", {
        url: targetUrl,
        script: UNIVERSAL_CRAWLER_SCRIPT
      });
      if (result?.skipped) return;

      const rawTasks = result?.tasks || [];
      const finalUrl = String(result?.finalUrl || targetUrl).toLowerCase();
      const pageTitle = String(result?.title || "");
      const isLogin =
        !rawTasks.length &&
        (finalUrl.includes("login") ||
          finalUrl.includes("signin") ||
          finalUrl.includes("accounts.google") ||
          /sign in|login/i.test(pageTitle));

      const now = Date.now();
      let statusMsg = "";

      if (isLogin) {
        statusMsg = "Skipped: LMS requires sign-in in Study Browser.";
      } else if (!rawTasks.length) {
        statusMsg = `Checked ${new URL(targetUrl).hostname} — no new assignments found.`;
      } else {
        const host = new URL(targetUrl).hostname.toLowerCase();
        const defaultSubject = host.includes("classroom")
          ? "Google Classroom"
          : host.includes("toddle")
          ? "Toddle LMS"
          : host.includes("canvas")
          ? "Canvas LMS"
          : host.includes("managebac")
          ? "ManageBac"
          : host || "Academic Page";
        const ranked = rankAndEnrichWebTasks(rawTasks, defaultSubject);
        const existingTitles = new Set(currentWs.tasks.map((t) => t.title.toLowerCase().trim()));
        const newTasks = ranked.filter((t) => !existingTitles.has(t.title.toLowerCase().trim()));

        if (newTasks.length > 0) {
          const nextWs = {
            ...currentWs,
            tasks: [...currentWs.tasks, ...newTasks]
          };
          await persist(nextWs);
          const msg = `Imported ${newTasks.length} new assignment${newTasks.length === 1 ? "" : "s"} from ${host}.`;
          statusMsg = msg;
          api().invoke("notify:show", { title: "Meredian · Auto-Crawl", body: msg }).catch(() => undefined);
        } else {
          statusMsg = `Checked ${host} — all ${ranked.length} assignment${ranked.length === 1 ? "" : "s"} already synced.`;
        }
      }

      setAutoCrawlLastRun(now);
      setAutoCrawlStatus(statusMsg);
      api()
        .invoke("settings:set", {
          autoCrawlLastRun: now,
          autoCrawlLastStatus: statusMsg
        })
        .catch(() => undefined);
    } catch (err) {
      const now = Date.now();
      const errMsg = err instanceof Error ? err.message : "Auto-crawl failed.";
      setAutoCrawlLastRun(now);
      setAutoCrawlStatus(`Error: ${errMsg}`);
      api()
        .invoke("settings:set", {
          autoCrawlLastRun: now,
          autoCrawlLastStatus: `Error: ${errMsg}`
        })
        .catch(() => undefined);
    } finally {
      setAutoCrawling(false);
    }
  }

  useEffect(() => {
    if (!window.meredian) return;
    const offNotice = window.meredian.on("notice", (data) => setNotice(`${data.title}: ${data.body}`));
    const offAutoCrawl = window.meredian.on("auto-crawl:trigger", (data) => {
      runAutoCrawl(data?.url);
    });
    return () => {
      offNotice();
      offAutoCrawl();
    };
  }, []);

  async function persist(next: Workspace) {
    setWorkspace(next);
    try {
      await api().invoke("workspace:set", next);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not save.");
    }
  }

  async function changeTheme(id: ThemeId) {
    setTheme(id);
    try {
      await api().invoke("settings:set", { theme: id });
    } catch {
      /* keep local theme */
    }
  }

  function navigateToPassageWithUrl(url: string) {
    const lmsOption = LMS_OPTIONS.find((l) => url.includes(l.id) || l.url === url);
    setWorkspace((prev) => ({
      ...prev,
      lms: { provider: lmsOption?.id || prev.lms.provider, portalUrl: url }
    }));
    setPage("passage");
  }

  if (isFocusWidget) {
    return <FocusFloatingWidget />;
  }

  if (boot) {
    return (
      <>
        <div className="app-bg" />
        <AmbientBackdrop />
        <div className="grain" />
        <div className="splash">
          <div style={{ textAlign: "center" }}>
            <div className="splash-emblem">
              <CompassMark />
            </div>
            <p className="kicker">School Workspace</p>
            <h1 className="mark">Meredian</h1>
            <div className="splash-rule" />
            <p className="muted">Assignments, deadlines, and revision for School Gmail & LMS portals</p>
          </div>
        </div>
      </>
    );
  }

  function finishTutorial() {
    setShowTutorial(false);
    try {
      localStorage.setItem("meridian_tutorial_seen", "1");
    } catch {
      /* ignore */
    }
    api().invoke("settings:set", { tutorialSeen: true }).catch(() => undefined);
  }

  if (!user) {
    return (
      <>
        <div className="app-bg" />
        <AmbientBackdrop />
        <div className="grain" />
        {showTutorial ? (
          <TutorialIntro onDone={finishTutorial} />
        ) : (
          <Auth
            onReplayTutorial={() => setShowTutorial(true)}
            onEnter={async (next) => {
              setUser(next);
              try {
                const rawWs = (await api().invoke("workspace:get")) || emptyWorkspace();
                const cleanWs = sanitizeWorkspace(rawWs);
                setWorkspace(cleanWs);
                if (JSON.stringify(rawWs.tasks) !== JSON.stringify(cleanWs.tasks)) {
                  api().invoke("workspace:set", cleanWs).catch(() => {});
                }
              } catch {
                setWorkspace(emptyWorkspace());
              }
            }}
          />
        )}
      </>
    );
  }

  const pages: Record<string, ReactNode> = {
    helm: (
      <Helm
        user={user}
        workspace={workspace}
        onPersist={persist}
        onOpenToddle={() => navigateToPassageWithUrl("https://web.toddleapp.com")}
        onOpenGmail={() => navigateToPassageWithUrl("https://mail.google.com")}
        onOpenClassroom={() => navigateToPassageWithUrl("https://classroom.google.com")}
      />
    ),
    passage: (
      <Passage
        user={user}
        workspace={workspace}
        onPersist={persist}
        onGoToCalendar={() => setPage("calendar")}
      />
    ),
    focus: <Focus />,
    calendar: (
      <CalendarView
        workspace={workspace}
        onPersist={persist}
        onNavigateToPassage={(targetUrl) => navigateToPassageWithUrl(targetUrl || "https://classroom.google.com")}
      />
    ),
    revision: <Revision user={user} workspace={workspace} onPersist={persist} />,
    vault: (
      <Vault
        user={user}
        workspace={workspace}
        onPersist={persist}
        onLaunchUrl={(url) => navigateToPassageWithUrl(url)}
      />
    ),
    settings: (
      <Settings
        user={user}
        workspace={workspace}
        theme={theme}
        openAtLogin={openAtLogin}
        autoCrawlEnabled={autoCrawlEnabled}
        autoCrawlUrl={autoCrawlUrl || workspace.lms.portalUrl || "https://classroom.google.com"}
        autoCrawlLastRun={autoCrawlLastRun}
        autoCrawlStatus={autoCrawlStatus}
        autoCrawling={autoCrawling}
        onAutoCrawlToggle={async (enabled, targetUrl) => {
          const cleanUrl = (targetUrl || autoCrawlUrl || workspace.lms.portalUrl || "https://classroom.google.com").trim();
          const normalized = cleanUrl.startsWith("http") ? cleanUrl : `https://${cleanUrl}`;
          setAutoCrawlEnabled(enabled);
          setAutoCrawlUrl(normalized);
          if (enabled) {
            try {
              const host = new URL(normalized).hostname.toLowerCase();
              const perms = workspace.crawlPermissions || [
                "classroom.google.com",
                "web.toddleapp.com",
                "canvas.instructure.com",
                "managebac.com",
                "mail.google.com",
                "google.com"
              ];
              if (host && !perms.some((d) => host === d || host.endsWith(`.${d}`))) {
                await persist({ ...workspace, crawlPermissions: [...perms, host] });
              }
            } catch {
              /* invalid URL handled in Settings UI */
            }
          }
          await api().invoke("settings:set", {
            autoCrawlEnabled: enabled,
            autoCrawlUrl: normalized,
            autoCrawlIntervalMinutes: 30
          });
        }}
        onAutoCrawlUrlSave={async (targetUrl) => {
          const cleanUrl = targetUrl.trim();
          const normalized = cleanUrl.startsWith("http") ? cleanUrl : `https://${cleanUrl}`;
          setAutoCrawlUrl(normalized);
          try {
            const host = new URL(normalized).hostname.toLowerCase();
            const perms = workspace.crawlPermissions || [
              "classroom.google.com",
              "web.toddleapp.com",
              "canvas.instructure.com",
              "managebac.com",
              "mail.google.com",
              "google.com"
            ];
            if (host && !perms.some((d) => host === d || host.endsWith(`.${d}`))) {
              await persist({ ...workspace, crawlPermissions: [...perms, host] });
            }
          } catch {
            /* keep URL */
          }
          await api().invoke("settings:set", {
            autoCrawlUrl: normalized,
            autoCrawlIntervalMinutes: 30
          });
        }}
        onRunAutoCrawlNow={(targetUrl) => runAutoCrawl(targetUrl)}
        onUserUpdate={(updated) => setUser(updated)}
        onTheme={changeTheme}
        onPersist={persist}
        onAuto={async (value) => {
          setOpenAtLogin(value);
          await api().invoke("settings:set", { openAtLogin: value });
        }}
        onResetWorkspace={async () => {
          try {
            const fresh = await api().invoke("workspace:reset");
            setWorkspace(fresh || emptyWorkspace());
            setNotice("Workspace reset to clean state.");
          } catch (e) {
            setNotice(e instanceof Error ? e.message : "Reset failed.");
          }
        }}
        onLogout={() => {
          api().invoke("auth:logout").catch(() => undefined);
          setUser(null);
        }}
      />
    )
  };

  return (
    <>
      <div className="app-bg" />
      <AmbientBackdrop />
      <div className="grain" />
      <div className="shell">
        <nav className="nav">
          <div className="brand">
            <div className="compass">
              <CompassMark />
            </div>
            <div>
              <b>Meredian</b>
              <span className="kicker">School Workspace</span>
            </div>
          </div>
          {[
            ["helm", "Home", LayoutDashboard],
            ["passage", "Browser", Compass],
            ["focus", "Focus Timer", Timer],
            ["calendar", "Calendar", CalendarDays],
            ["revision", "Revision", BookOpen],
            ["vault", "Saved Logins", KeyRound],
            ["settings", "Settings", SettingsIcon]
          ].map(([id, label, Icon]) => (
            <button key={id as string} className={page === id ? "active" : ""} onClick={() => setPage(id as string)}>
              <Icon size={18} />
              <span className="label">{label as string}</span>
            </button>
          ))}
          <div style={{ marginTop: "auto", marginBottom: 12, padding: "8px 10px", borderRadius: 12, border: "1px solid var(--line)", background: "color-mix(in srgb, var(--panel) 50%, transparent)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>
              <Palette size={13} color="var(--accent)" />
              <span style={{ fontWeight: 600 }}>Theme Palette</span>
            </div>
            <select
              value={theme}
              style={{ width: "100%", fontSize: 12, padding: "5px 8px", background: "var(--panel-solid)", color: "var(--ink)", border: "1px solid var(--line)", borderRadius: 8, outline: "none" }}
              onChange={(e) => changeTheme(e.target.value as ThemeId)}
            >
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.type})
                </option>
              ))}
            </select>
          </div>
          <div className="muted" style={{ fontSize: 12, padding: "0 10px", wordBreak: "break-all" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--accent)" }}>
              <Mail size={13} /> {user.schoolGmail || user.email}
            </span>
            <br />
            {user.school || "School Workspace"}
          </div>
        </nav>
        <main className="main">
          {notice && (
            <div className="panel card" style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 8 }}>
              <Bell size={14} /> <span>{notice}</span>
              <button className="linkish" style={{ marginLeft: "auto", fontSize: 12 }} onClick={() => setNotice("")}>
                Dismiss
              </button>
            </div>
          )}
          {pages[page]}
        </main>
      </div>
    </>
  );
}

const TUTORIAL_STEPS = [
  {
    id: "helm",
    nav: "Helm",
    title: "Track deadlines in one place",
    hint: "Click Helm in the sidebar to see upcoming Toddle & Gmail assignments with difficulty ratings."
  },
  {
    id: "browser",
    nav: "Study Browser",
    title: "Sync your school portals",
    hint: "Click Study Browser to sign in to Toddle, Classroom, or Gmail and auto-import tasks."
  },
  {
    id: "papers",
    nav: "Paper Forge",
    title: "Build custom revision papers",
    hint: "Click Paper Forge to generate practice papers and mark schemes from your syllabus."
  },
  {
    id: "vault",
    nav: "Saved Logins",
    title: "Keep credentials encrypted locally",
    hint: "Click Saved Logins to store school portal passwords with AES-256-GCM encryption on this PC."
  }
];

function TutorialIntro({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hasVideo, setHasVideo] = useState(true);

  useEffect(() => {
    if (hasVideo || !playing) return;
    const id = setInterval(() => {
      setStep((prev) => (prev + 1) % TUTORIAL_STEPS.length);
    }, 4500);
    return () => clearInterval(id);
  }, [hasVideo, playing]);

  const current = TUTORIAL_STEPS[step];

  return (
    <div className="auth">
      <div className="panel tutorial-card">
        <div className="tutorial-head">
          <div>
            <p className="kicker">Welcome to Meredian</p>
            <h2 style={{ margin: "4px 0 0" }}>Quick Tour Before You Sign In</h2>
          </div>
          <button type="button" className="btn ghost" onClick={onDone}>
            Skip
          </button>
        </div>

        {hasVideo ? (
          <div className="tutorial-video-wrap">
            <video
              className="tutorial-video"
              src="./tutorial.mp4"
              autoPlay
              controls
              playsInline
              onEnded={onDone}
              onError={() => setHasVideo(false)}
            />
          </div>
        ) : (
          <div className="tutorial-stage">
            <div className="tutorial-mock-nav">
              {TUTORIAL_STEPS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  className={`tutorial-mock-item ${idx === step ? "active" : ""}`}
                  onClick={() => {
                    setStep(idx);
                    setPlaying(false);
                  }}
                >
                  <span className="tutorial-dot-indicator" />
                  <span>{item.nav}</span>
                </button>
              ))}
            </div>
            <div className="tutorial-preview">
              <span className="status-pill">
                <Sparkles size={12} /> Click &ldquo;{current.nav}&rdquo;
              </span>
              <h3 style={{ margin: "12px 0 6px" }}>{current.title}</h3>
              <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
                {current.hint}
              </p>
            </div>
          </div>
        )}

        <div className="tutorial-foot">
          {!hasVideo ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setPlaying((p) => !p)}
                title={playing ? "Pause tour" : "Play tour"}
              >
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <div className="tutorial-dots">
                {TUTORIAL_STEPS.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={`Step ${idx + 1}`}
                    className={`tutorial-dot ${idx === step ? "active" : ""}`}
                    onClick={() => {
                      setStep(idx);
                      setPlaying(false);
                    }}
                  />
                ))}
              </div>
            </div>
          ) : (
            <span className="muted" style={{ fontSize: 12 }}>
              Watch the intro or skip straight to sign in.
            </span>
          )}
          <div style={{ display: "flex", gap: 10 }}>
            {!hasVideo && step < TUTORIAL_STEPS.length - 1 && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setStep((s) => s + 1);
                  setPlaying(false);
                }}
              >
                Next <ArrowRight size={14} />
              </button>
            )}
            <button type="button" className="btn" onClick={onDone}>
              Continue to Sign In <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Auth({ onEnter, onReplayTutorial }: { onEnter: (user: User) => void; onReplayTutorial: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [form, setForm] = useState({ name: "", schoolGmail: "", school: "", password: "", confirm: "" });
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setError("");
    const email = form.schoolGmail.trim().toLowerCase();
    if (!email) {
      setError("Please provide your School Gmail address.");
      return;
    }
    if (!email.includes("@") || !email.includes(".")) {
      setError("Please enter a valid School Gmail or Google Workspace address.");
      return;
    }
    try {
      if (mode === "signup") {
        if (!form.name.trim()) throw new Error("Full name is required.");
        if (form.password.length < 6) throw new Error("Password must be at least 6 characters.");
        if (form.password !== form.confirm) throw new Error("Passwords do not match.");
        const user = await api().invoke("auth:signup", {
          name: form.name,
          schoolGmail: email,
          email,
          school: form.school,
          password: form.password
        });
        onEnter(user);
      } else {
        const user = await api().invoke("auth:login", {
          schoolGmail: email,
          email,
          password: form.password
        });
        onEnter(user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not authenticate.");
    }
  }

  function appendDomain(suffix: string) {
    const current = form.schoolGmail.split("@")[0] || "";
    setForm({ ...form, schoolGmail: `${current}${suffix}` });
  }

  return (
    <div className="auth">
      <div className="panel auth-card">
        <div className="auth-story">
          <p className="kicker">School Google Workspace</p>
          <h1 className="mark" style={{ fontSize: 52 }}>
            Your school workspace on Gmail.
          </h1>
          <p className="muted" style={{ lineHeight: 1.6, marginTop: 12 }}>
            One place for student life. Connect your school Google Workspace, track Toddle and Classroom deadlines with difficulty ratings,
            study in a focused browser, and build custom revision papers.
          </p>
          <div className="grid two" style={{ marginTop: 24, gap: 14 }}>
            <div className="auth-feature">
              <Waves size={18} color="var(--accent)" />
              <p>Toddle & School Gmail directly integrated with assignment crawling.</p>
            </div>
            <div className="auth-feature">
              <Anchor size={18} color="var(--accent)" />
              <p>Credentials encrypted with AES-256-GCM directly on this Windows device.</p>
            </div>
          </div>
        </div>
        <div className="auth-form">
          <p className="kicker">{mode === "signup" ? "Create your account" : "Welcome back"}</p>
          <h2>{mode === "signup" ? "School Sign up" : "Sign in"}</h2>
          {mode === "signup" && (
            <>
              <label className="field">
                <span>Full name</span>
                <input
                  placeholder="e.g. Alex Vance"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="field">
                <span>School / Institution</span>
                <input
                  placeholder="e.g. Victorious Kids Educares"
                  value={form.school}
                  onChange={(e) => setForm({ ...form, school: e.target.value })}
                />
              </label>
            </>
          )}
          <label className="field">
            <span>School Gmail address</span>
            <input
              placeholder="student@school.edu or name@gmail.com"
              value={form.schoolGmail}
              onChange={(e) => setForm({ ...form, schoolGmail: e.target.value })}
            />
          </label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
            <span className="muted" style={{ fontSize: 11, alignSelf: "center" }}>
              Quick domain:
            </span>
            {["@student.", "@school.edu", "@school.org", "@gmail.com"].map((d) => (
              <button key={d} type="button" className="tag-chip" onClick={() => appendDomain(d)}>
                {d}
              </button>
            ))}
          </div>
          <label className="field">
            <span>Meredian master password</span>
            <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
              <input
                style={{ width: "100%", paddingRight: 38 }}
                type={showPw ? "text" : "password"}
                placeholder="Meredian master password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && mode === "login" && submit()}
              />
              <button
                type="button"
                className="linkish"
                style={{ position: "absolute", right: 10, color: "var(--muted)" }}
                onClick={() => setShowPw((v) => !v)}
                title={showPw ? "Hide password" : "Show password"}
              >
                {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>
          {mode === "signup" && (
            <label className="field">
              <span>Confirm master password</span>
              <input
                type={showPw ? "text" : "password"}
                placeholder="Confirm password"
                value={form.confirm}
                onChange={(e) => setForm({ ...form, confirm: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && submit()}
              />
            </label>
          )}
          <p className="error">{error}</p>
          <button className="btn" style={{ width: "100%", marginTop: 4 }} onClick={submit}>
            {mode === "signup" ? "Open Workspace with School Gmail" : "Enter Meredian"}
          </button>
          <p style={{ textAlign: "center", marginTop: 14 }}>
            <button className="linkish" onClick={() => setMode(mode === "signup" ? "login" : "signup")}>
              {mode === "signup" ? "Already registered? Sign in" : "Need an account? Register with School Gmail"}
            </button>
          </p>
          <p style={{ textAlign: "center", marginTop: 8 }}>
            <button type="button" className="linkish" style={{ fontSize: 12, color: "var(--muted)" }} onClick={onReplayTutorial}>
              Watch quick tutorial
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}

function Helm({
  user,
  workspace,
  onPersist,
  onOpenToddle,
  onOpenGmail,
  onOpenClassroom
}: {
  user: User;
  workspace: Workspace;
  onPersist: (w: Workspace) => void;
  onOpenToddle: () => void;
  onOpenGmail: () => void;
  onOpenClassroom: () => void;
}) {
  const openTasks = workspace.tasks.filter((t) => !t.done);
  const upcoming = [...openTasks]
    .sort((a, b) => {
      const aDated = !a.noDueDate && isValidDate(a.due);
      const bDated = !b.noDueDate && isValidDate(b.due);
      if (aDated && bDated) return +new Date(a.due) - +new Date(b.due);
      if (aDated) return -1;
      if (bDated) return 1;
      return (b.difficulty || 3) - (a.difficulty || 3);
    })
    .slice(0, 6);
  const load = openTasks.reduce((s, t) => s + t.lengthMinutes, 0);
  const todayLabel = new Date().toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  const dueSoonCount = openTasks.filter((t) => {
    if (t.noDueDate || !isValidDate(t.due)) return false;
    const diff = +new Date(t.due) - Date.now();
    return diff >= 0 && diff <= 48 * 3600 * 1000;
  }).length;
  const diffCounts = [1, 2, 3, 4, 5].map((d) => openTasks.filter((t) => (t.difficulty || 3) === d).length);
  const diffColors = ["var(--ok)", "#38bdf8", "var(--warn)", "#fb923c", "var(--danger)"];

  const [hoveredTask, setHoveredTask] = useState<Task | null>(null);
  const toLocalDayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayKey = toLocalDayKey(new Date());
  const [selectedDay, setSelectedDay] = useState<string>(todayKey);
  const [selY, selM, selD] = selectedDay.split("-").map(Number);
  const selectedDateObj = selY && selM && selD ? new Date(selY, selM - 1, selD) : new Date();
  const isViewingToday = selectedDay === todayKey;
  const selectedDateLabel = selectedDateObj.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
  const shiftSelectedDay = (delta: number) => {
    const next = new Date(selectedDateObj);
    next.setDate(next.getDate() + delta);
    setSelectedDay(toLocalDayKey(next));
  };
  const dayTasks = workspace.tasks
    .filter((t) => !t.noDueDate && isValidDate(t.due) && sameDay(new Date(t.due), selectedDateObj))
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const timeDiff = +new Date(a.due) - +new Date(b.due);
      if (timeDiff !== 0) return timeDiff;
      return (b.difficulty || 3) - (a.difficulty || 3);
    });
  const dayDoneCount = dayTasks.filter((t) => t.done).length;
  const dayOpenMinutes = dayTasks.filter((t) => !t.done).reduce((s, t) => s + (t.lengthMinutes || 0), 0);

  return (
    <>
      <div className="topbar">
        <div>
          <span className="kicker" style={{ display: "block", marginBottom: 4 }}>
            {todayLabel} · {openTasks.length} open{dueSoonCount > 0 ? ` · ${dueSoonCount} due within 48h` : ""}
          </span>
          <h1>Welcome back, {user.name.split(" ")[0]}</h1>
        </div>
        <div className="row" style={{ flex: "0 0 auto", gap: 8 }}>
          <button className="btn tiny ghost" onClick={onOpenToddle}>
            <Sparkles size={14} style={{ marginRight: 6 }} /> Open Toddle
          </button>
          <button className="btn tiny ghost" onClick={onOpenGmail}>
            <Mail size={14} style={{ marginRight: 6 }} /> School Gmail
          </button>
          <button className="btn tiny ghost" onClick={onOpenClassroom}>
            <Globe size={14} style={{ marginRight: 6 }} /> Classroom
          </button>
        </div>
      </div>
      <div className="grid cards">
        <div className="grid" style={{ gap: 16 }}>
          <div className="panel card">
            <div className="card-head" style={{ flexWrap: "wrap", gap: 10 }}>
              <div className="card-title-wrap">
                <div className="card-icon">
                  <CalendarDays size={16} />
                </div>
                <div>
                  <h3 style={{ margin: 0 }}>
                    {isViewingToday ? "Today's Assignments" : `Assignments · ${selectedDateLabel}`}
                  </h3>
                  {dayTasks.length > 0 && (
                    <span className="muted" style={{ fontSize: 12 }}>
                      {dayOpenMinutes > 0 ? `${dayOpenMinutes} min remaining` : "All caught up for this day"}
                    </span>
                  )}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <button
                  className="btn tiny ghost"
                  title="Previous day"
                  onClick={() => shiftSelectedDay(-1)}
                  style={{ padding: "5px 8px" }}
                >
                  <ArrowLeft size={13} />
                </button>
                <input
                  type="date"
                  value={selectedDay}
                  aria-label="Select day for assignments"
                  onChange={(e) => {
                    if (e.target.value) setSelectedDay(e.target.value);
                  }}
                  style={{
                    fontSize: 12,
                    padding: "4px 8px",
                    borderRadius: 8,
                    border: "1px solid var(--line)",
                    background: "var(--panel-solid)",
                    color: "var(--ink)"
                  }}
                />
                <button
                  className="btn tiny ghost"
                  title="Next day"
                  onClick={() => shiftSelectedDay(1)}
                  style={{ padding: "5px 8px" }}
                >
                  <ArrowRight size={13} />
                </button>
                {!isViewingToday && (
                  <button className="btn tiny ghost" onClick={() => setSelectedDay(todayKey)}>
                    Today
                  </button>
                )}
                <span className="pill">
                  {dayTasks.length === 0 ? "0 due" : `${dayDoneCount}/${dayTasks.length} done`}
                </span>
              </div>
            </div>
            {dayTasks.length === 0 && (
              <div className="empty-state" style={{ padding: "22px 16px" }}>
                <div className="empty-state-icon">
                  <CalendarDays size={18} />
                </div>
                <b style={{ display: "block", fontSize: 14, marginBottom: 4 }}>
                  Nothing due on {isViewingToday ? "today" : selectedDateLabel}
                </b>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Use the date arrows above to check another day's assignments.
                </p>
              </div>
            )}
            {dayTasks.map((task) => (
              <div
                className={`task-row diff-${task.difficulty || 3}`}
                key={`day-${task.id}`}
                onMouseEnter={() => setHoveredTask(task)}
                style={task.done ? { opacity: 0.65 } : undefined}
              >
                <div>
                  <b style={task.done ? { textDecoration: "line-through" } : undefined}>{task.title}</b>
                  <div className="muted" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 2, flexWrap: "wrap" }}>
                    <span>{task.subject}</span>
                    <span>·</span>
                    <span>{formatTime(task.due) || "Due today"}</span>
                    <span>·</span>
                    <span>{task.lengthMinutes || 45}m</span>
                    <span className={`pill-source source-${task.source || "personal"}`}>
                      {task.source === "gmail" ? "Gmail" : task.source === "lms" ? "LMS" : task.source}
                    </span>
                  </div>
                </div>
                <span className={`pill diff-${task.difficulty}`}>D{task.difficulty}</span>
                <button
                  className="btn tiny ghost"
                  onClick={() =>
                    onPersist({
                      ...workspace,
                      tasks: workspace.tasks.map((t) => (t.id === task.id ? { ...t, done: !t.done } : t))
                    })
                  }
                >
                  {task.done ? "Undo" : "Done"}
                </button>
              </div>
            ))}
          </div>
          <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <CheckSquare size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Upcoming Tasks</h3>
            </div>
            <span className="pill">
              {upcoming.length} of {openTasks.length} open
            </span>
          </div>
          {upcoming.length === 0 && (
            <div className="empty-state">
              <div className="empty-state-icon">
                <Compass size={20} />
              </div>
              <b style={{ display: "block", fontSize: 14, marginBottom: 4 }}>Clear horizon</b>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                No open tasks! Crawl school pages or chart a personal task to populate your calendar.
              </p>
            </div>
          )}
          {upcoming.map((task) => (
            <div
              className={`task-row diff-${task.difficulty || 3}`}
              key={task.id}
              onMouseEnter={() => setHoveredTask(task)}
            >
              <div>
                <b>{task.title}</b>
                <div className="muted" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 2, flexWrap: "wrap" }}>
                  <span>{task.subject}</span>
                  <span>·</span>
                  <span>
                    {task.noDueDate || !task.due ? (
                      <span className="pill no-due" style={{ fontSize: 10, padding: "1px 6px" }}>No Due Date</span>
                    ) : (
                      `${formatDay(task.due)} ${formatTime(task.due)}`
                    )}
                  </span>
                  {task.points && <span>· {task.points} pts</span>}
                  <span className={`pill-source source-${task.source || "personal"}`}>
                    {task.source === "gmail" ? "Gmail" : task.source === "lms" ? "LMS" : task.source}
                  </span>
                </div>
              </div>
              <span className={`pill diff-${task.difficulty}`}>D{task.difficulty}</span>
              <button
                className="btn tiny ghost"
                onClick={() =>
                  onPersist({
                    ...workspace,
                    tasks: workspace.tasks.map((t) => (t.id === task.id ? { ...t, done: true } : t))
                  })
                }
              >
                Done
              </button>
            </div>
          ))}
          {hoveredTask && (
            <div className="task-hover-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 6 }}>
                <b style={{ fontSize: 14, lineHeight: 1.35 }}>{hoveredTask.title}</b>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <span className={`pill diff-${hoveredTask.difficulty || 3}`}>D{hoveredTask.difficulty || 3}</span>
                  <button
                    className="linkish"
                    title="Dismiss preview"
                    onClick={() => setHoveredTask(null)}
                    style={{ padding: 2 }}
                  >
                    <X size={14} color="var(--muted)" />
                  </button>
                </div>
              </div>
              <div className="muted" style={{ fontSize: 12, display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                <span>{hoveredTask.subject}</span>
                <span>·</span>
                <span>
                  {hoveredTask.noDueDate || !hoveredTask.due
                    ? "No Due Date"
                    : `${formatDay(hoveredTask.due)} ${formatTime(hoveredTask.due)}`}
                </span>
                <span>·</span>
                <span>{hoveredTask.lengthMinutes || 45} min focus</span>
                {hoveredTask.points && <span>· {hoveredTask.points} pts</span>}
              </div>
              {(hoveredTask.gradeType || hoveredTask.rubricCriterion) && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                  {hoveredTask.gradeType && (
                    <span className="pill" style={{ fontSize: 10 }}>{hoveredTask.gradeType}</span>
                  )}
                  {hoveredTask.rubricCriterion && (
                    <span className="pill" style={{ fontSize: 10, borderColor: "var(--accent)", color: "var(--accent)" }}>
                      {hoveredTask.rubricCriterion}
                    </span>
                  )}
                </div>
              )}
              <p className="muted" style={{ fontSize: 12, lineHeight: 1.45, margin: "0 0 10px", maxHeight: 88, overflowY: "auto" }}>
                {hoveredTask.notes?.trim() || "No extra assignment notes captured yet."}
              </p>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button
                  className="btn tiny ghost"
                  onClick={() => {
                    const subj = hoveredTask.subject.toLowerCase();
                    if (subj.includes("toddle")) onOpenToddle();
                    else if (hoveredTask.source === "gmail") onOpenGmail();
                    else onOpenClassroom();
                    setHoveredTask(null);
                  }}
                >
                  <ExternalLink size={12} /> Open Portal
                </button>
                <button
                  className="btn tiny"
                  onClick={() => {
                    onPersist({
                      ...workspace,
                      tasks: workspace.tasks.map((t) => (t.id === hoveredTask.id ? { ...t, done: true } : t))
                    });
                    setHoveredTask(null);
                  }}
                >
                  <Check size={12} /> Mark Done
                </button>
              </div>
            </div>
          )}
          </div>
        </div>
        <div className="grid" style={{ gap: 16 }}>
          <div className="panel card">
            <div className="card-head">
              <h3 style={{ margin: 0 }}>School LMS & Google Workspace</h3>
              <span className="status-pill">
                <span className="status-dot" /> Connected
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  background: "rgba(234, 67, 53, 0.14)",
                  border: "1px solid rgba(234, 67, 53, 0.28)",
                  display: "grid",
                  placeItems: "center",
                  color: "#ea4335"
                }}
              >
                <Mail size={18} />
              </div>
              <div>
                <b style={{ fontSize: 14 }}>{user.schoolGmail || user.email}</b>
                <div className="muted" style={{ fontSize: 12 }}>
                  {user.school || "Active School Profile"}
                </div>
              </div>
            </div>
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn tiny ghost" onClick={onOpenToddle}>
                Toddle Portal
              </button>
              <button className="btn tiny ghost" onClick={onOpenGmail}>
                Launch Gmail
              </button>
            </div>
          </div>
          <div className="panel card stat-card">
            <div className="card-head" style={{ marginBottom: 4 }}>
              <div className="card-title-wrap">
                <div className="card-icon">
                  <Clock size={16} />
                </div>
                <h3 style={{ margin: 0 }}>Open Workload</h3>
              </div>
              <span className="muted" style={{ fontSize: 12 }}>
                {openTasks.length} task{openTasks.length === 1 ? "" : "s"}
              </span>
            </div>
            <p className="stat">{Math.round(load / 60)}h</p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Rated length across unfinished assignments
            </p>
            {openTasks.length > 0 && (
              <div className="workload-bar" title="Workload distribution by difficulty (D1–D5)">
                {diffCounts.map((count, idx) =>
                  count > 0 ? (
                    <div
                      key={idx}
                      className="workload-seg"
                      style={{
                        width: `${(count / openTasks.length) * 100}%`,
                        background: diffColors[idx]
                      }}
                    />
                  ) : null
                )}
              </div>
            )}
          </div>
          <div className="panel card">
            <div className="card-head" style={{ marginBottom: 8 }}>
              <div className="card-title-wrap">
                <div className="card-icon">
                  <Bell size={16} />
                </div>
                <h3 style={{ margin: 0 }}>Smart Reminders</h3>
              </div>
            </div>
            <p style={{ fontSize: 13, lineHeight: 1.5, margin: 0 }}>
              Harder and longer tasks alert you earlier, keeping you ahead of school deadlines.
            </p>
            <div className="lead-scale">
              <div className="lead-step">
                <b style={{ color: "var(--ok)" }}>D1 – D2</b>
                <span className="muted">1–2 days ahead</span>
              </div>
              <div className="lead-step">
                <b style={{ color: "var(--warn)" }}>D3 – D4</b>
                <span className="muted">3–4 days ahead</span>
              </div>
              <div className="lead-step">
                <b style={{ color: "var(--danger)" }}>D5 · 3h+</b>
                <span className="muted">5 days ahead</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Passage({
  user,
  workspace,
  onPersist,
  onGoToCalendar
}: {
  user: User;
  workspace: Workspace;
  onPersist: (w: Workspace) => void;
  onGoToCalendar: () => void;
}) {
  const provider = LMS_OPTIONS.find((l) => l.id === workspace.lms.provider) || LMS_OPTIONS[0];
  const [url, setUrl] = useState(workspace.lms.portalUrl || provider.url);
  const [blocked, setBlocked] = useState(false);
  const [focusOnly, setFocusOnly] = useState(false);
  const [copiedGmail, setCopiedGmail] = useState(false);
  const [crawling, setCrawling] = useState(false);
  const [glanceOpen, setGlanceOpen] = useState(false);
  const openTasks = workspace.tasks.filter((t) => !t.done).slice(0, 8);
  const [crawlModal, setCrawlModal] = useState<{
    open: boolean;
    tasks: RankedAcademicTask[];
    selectedIds: Set<string>;
    domain: string;
    message: string;
  }>({
    open: false,
    tasks: [],
    selectedIds: new Set(),
    domain: "",
    message: ""
  });

  const hostRef = useRef<HTMLDivElement>(null);
  const webRef = useRef<(HTMLElement & {
    src: string;
    goBack?: () => void;
    goForward?: () => void;
    reload?: () => void;
    executeJavaScript?: (code: string) => Promise<any>;
  }) | null>(null);
  const focusOnlyRef = useRef(focusOnly);
  const portalUrlRef = useRef(workspace.lms.portalUrl);

  useEffect(() => {
    focusOnlyRef.current = focusOnly;
    portalUrlRef.current = workspace.lms.portalUrl;
    setBlocked(focusOnly && !isStudyUrl(url, workspace.lms.portalUrl));
  }, [focusOnly, workspace.lms.portalUrl, url]);

  const currentDomain = (() => {
    try {
      return new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
    } catch {
      return "";
    }
  })();

  const permittedDomains = workspace.crawlPermissions || [
    "classroom.google.com",
    "web.toddleapp.com",
    "canvas.instructure.com",
    "managebac.com",
    "mail.google.com",
    "google.com"
  ];
  const isPermitted = permittedDomains.some((d) => currentDomain && (currentDomain.includes(d) || d.includes(currentDomain)));

  function grantCurrentDomainPermission() {
    if (!currentDomain) return;
    if (!workspace.crawlPermissions?.includes(currentDomain)) {
      const next = [...(workspace.crawlPermissions || permittedDomains), currentDomain];
      onPersist({ ...workspace, crawlPermissions: next });
    }
  }

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = "";
    const view = document.createElement("webview") as HTMLElement & {
      src: string;
      goBack: () => void;
      goForward: () => void;
      reload: () => void;
      executeJavaScript: (code: string) => Promise<any>;
    };
    view.setAttribute("partition", "persist:meredian-school-google");
    view.setAttribute("allowpopups", "true");
    view.setAttribute("useragent", CHROME_UA);
    view.style.width = "100%";
    view.style.height = "100%";
    view.src = url;
    view.addEventListener("did-navigate", (event: Event) => {
      const next = (event as Event & { url: string }).url;
      setUrl(next);
      if (focusOnlyRef.current && !isStudyUrl(next, portalUrlRef.current)) setBlocked(true);
      else setBlocked(false);
    });
    host.appendChild(view);
    webRef.current = view;
  }, []);

  function go(next: string) {
    const target = next.startsWith("http") ? next : `https://${next}`;
    setUrl(target);
    setBlocked(focusOnly && !isStudyUrl(target, workspace.lms.portalUrl));
    if (webRef.current) webRef.current.src = target;
  }

  function handleBack() {
    try {
      webRef.current?.goBack?.();
    } catch {}
  }

  function handleForward() {
    try {
      webRef.current?.goForward?.();
    } catch {}
  }

  function handleReload() {
    try {
      webRef.current?.reload?.();
    } catch {
      if (webRef.current) webRef.current.src = url;
    }
  }

  function openExternal() {
    api().invoke("shell:open", url).catch(() => undefined);
  }

  function copySchoolGmail() {
    const emailToCopy = user.schoolGmail || user.email;
    navigator.clipboard.writeText(emailToCopy).catch(() => undefined);
    setCopiedGmail(true);
    setTimeout(() => setCopiedGmail(false), 3000);
  }

  async function crawlWebpage() {
    setCrawling(true);
    grantCurrentDomainPermission();
    try {
      if (!webRef.current || typeof (webRef.current as any).executeJavaScript !== "function") {
        throw new Error("Embedded browser is initializing. Please wait a moment.");
      }
      const result = await (webRef.current as any).executeJavaScript(UNIVERSAL_CRAWLER_SCRIPT);
      const rawTasks = result?.tasks || [];

      if (!rawTasks.length) {
        const isLogin =
          url.includes("login") ||
          url.includes("signin") ||
          url.includes("accounts.google") ||
          (result?.title && /sign in|login/i.test(result.title));

        setCrawlModal({
          open: true,
          tasks: [],
          selectedIds: new Set(),
          domain: currentDomain,
          message: isLogin
            ? "You are currently on a login screen. Sign in with your school account first, then click 'Crawl Assignments'!"
            : `No assignments or deadlines were detected on this page (${currentDomain || "current site"}). Navigate to an assignments, coursework, or calendar view and try again.`
        });
        return;
      }

      const defaultSubject = currentDomain.includes("classroom")
        ? "Google Classroom"
        : currentDomain.includes("toddle")
        ? "Toddle LMS"
        : currentDomain.includes("canvas")
        ? "Canvas LMS"
        : currentDomain || "Academic Page";

      const ranked = rankAndEnrichWebTasks(rawTasks, defaultSubject);
      const datedCount = ranked.filter((t) => !t.noDueDate && isValidDate(t.due)).length;
      const undatedCount = ranked.length - datedCount;

      setCrawlModal({
        open: true,
        tasks: ranked,
        selectedIds: new Set(ranked.map((t) => t.id)),
        domain: currentDomain,
        message: `Extracted ${ranked.length} assignment${ranked.length === 1 ? "" : "s"} from ${currentDomain || "page"}! (${datedCount} with deadlines, ${undatedCount} with no due date). Evaluated with academic grading & difficulty standards.`
      });
    } catch (err) {
      setCrawlModal({
        open: true,
        tasks: [],
        selectedIds: new Set(),
        domain: currentDomain,
        message: err instanceof Error ? err.message : "Crawl failed. Please verify webpage is loaded."
      });
    } finally {
      setCrawling(false);
    }
  }

  function commitSelectedTasks() {
    const selected = crawlModal.tasks.filter((t) => crawlModal.selectedIds.has(t.id));
    if (!selected.length) {
      setCrawlModal({ ...crawlModal, open: false });
      return;
    }
    const existingTitles = new Set(workspace.tasks.map((t) => t.title.toLowerCase().trim()));
    const newTasks = selected.filter((t) => !existingTitles.has(t.title.toLowerCase().trim()));

    onPersist({
      ...workspace,
      tasks: [...workspace.tasks, ...newTasks]
    });

    setCrawlModal({ ...crawlModal, open: false });
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Study Browser</h1>
        </div>
        <div className="row" style={{ flex: "0 0 auto", gap: 10, alignItems: "center" }}>
          <div
            className="study-glance-wrap"
            onMouseEnter={() => setGlanceOpen(true)}
            onMouseLeave={() => setGlanceOpen(false)}
          >
            <span className="pill" style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <CheckCircle2 size={13} color="var(--accent)" />
              {workspace.tasks.filter((t) => !t.done).length} Open Tasks
            </span>
            {glanceOpen && (
              <div className="study-glance-menu">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <b style={{ fontSize: 12 }}>Upcoming Assignments</b>
                  <button className="linkish" style={{ fontSize: 11 }} onClick={onGoToCalendar}>
                    View Calendar
                  </button>
                </div>
                {openTasks.length === 0 ? (
                  <p className="muted" style={{ fontSize: 12, margin: 0 }}>All caught up! No open assignments.</p>
                ) : (
                  openTasks.map((t) => (
                    <div
                      key={t.id}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 8,
                        padding: "6px 4px",
                        borderBottom: "1px solid var(--line)"
                      }}
                    >
                      <button
                        className="linkish"
                        title="Mark done"
                        onClick={() =>
                          onPersist({
                            ...workspace,
                            tasks: workspace.tasks.map((item) => (item.id === t.id ? { ...item, done: true } : item))
                          })
                        }
                      >
                        <Circle size={14} color="var(--muted)" />
                      </button>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.3 }}>{t.title}</div>
                        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                          {t.subject} · {t.noDueDate || !t.due ? "No Due Date" : formatDay(t.due)}
                        </div>
                      </div>
                      <span className={`pill diff-${t.difficulty || 3}`} style={{ fontSize: 10, padding: "1px 6px" }}>
                        D{t.difficulty || 3}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
          {currentDomain && (
            isPermitted ? (
              <span className="crawl-permission-badge" title={`Meredian has permission to crawl ${currentDomain}`}>
                <ShieldCheck size={14} /> Permitted: {currentDomain}
              </span>
            ) : (
              <button
                className="btn tiny ghost"
                style={{ borderColor: "var(--ok)", color: "var(--ok)" }}
                onClick={grantCurrentDomainPermission}
                title="Click to authorize crawling on this domain"
              >
                <ShieldCheck size={14} style={{ marginRight: 4 }} /> Permit Crawl: {currentDomain}
              </button>
            )
          )}
          <button
            className="btn tiny"
            onClick={crawlWebpage}
            disabled={crawling}
          >
            <Sparkles size={14} style={{ marginRight: 6 }} />
            {crawling ? "Crawling Page..." : `Crawl ${currentDomain || "Webpage"} Assignments`}
          </button>
          <button className="btn tiny ghost" onClick={copySchoolGmail} title="Click to copy your School Gmail for login boxes">
            {copiedGmail ? <Check size={14} style={{ marginRight: 4 }} color="var(--ok)" /> : <Copy size={14} style={{ marginRight: 4 }} />}
            {copiedGmail ? "Gmail Copied!" : "Copy School Gmail"}
          </button>
          <label className="pill" style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input type="checkbox" checked={focusOnly} onChange={(e) => setFocusOnly(e.target.checked)} />
            Focus Lock
          </label>
        </div>
      </div>

      <div className="passage">
        <div className="panel passage-toolbar">
          <div className="passage-row">
            <div style={{ display: "flex", gap: 4 }}>
              <button className="icon-btn" title="Back" onClick={handleBack}>
                <ArrowLeft size={16} />
              </button>
              <button className="icon-btn" title="Forward" onClick={handleForward}>
                <ArrowRight size={16} />
              </button>
              <button className="icon-btn" title="Reload" onClick={handleReload}>
                <RotateCw size={16} />
              </button>
            </div>
            <select
              className="lms-select"
              aria-label="Choose LMS"
              value={workspace.lms.provider}
              onChange={(e) => {
                const lms = LMS_OPTIONS.find((l) => l.id === e.target.value)!;
                onPersist({ ...workspace, lms: { provider: lms.id, portalUrl: lms.url } });
                go(lms.url);
              }}
            >
              {LMS_OPTIONS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <div style={{ display: "flex", flex: 1, minWidth: 220, position: "relative", alignItems: "center" }}>
              <Search size={15} color="var(--muted)" style={{ position: "absolute", left: 12, pointerEvents: "none" }} />
              <input
                className="box-input"
                style={{ width: "100%", paddingLeft: 34 }}
                placeholder="Enter school portal URL or search..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && go(url)}
              />
            </div>
            <button className="btn tiny" onClick={() => go(url)}>
              Go
            </button>
            <button className="icon-btn" title="Open in Windows Default Browser" onClick={openExternal}>
              <ExternalLink size={16} />
            </button>
          </div>
          <div className="passage-quickbar">
            <span className="muted" style={{ fontSize: 11, marginRight: 4 }}>Quick open:</span>
            <button
              className={`tag-chip ${url.includes("classroom.google.com") ? "active" : ""}`}
              onClick={() => go("https://classroom.google.com")}
            >
              Classroom
            </button>
            <button
              className={`tag-chip ${url.includes("toddle") ? "active" : ""}`}
              onClick={() => go("https://web.toddleapp.com")}
            >
              Toddle
            </button>
            <button
              className={`tag-chip ${url.includes("mail.google.com") ? "active" : ""}`}
              onClick={() => go("https://mail.google.com")}
            >
              Gmail
            </button>
            <button
              className={`tag-chip ${url.includes("canvas") || url.includes("instructure") ? "active" : ""}`}
              onClick={() => go("https://canvas.instructure.com")}
            >
              Canvas
            </button>
            <button
              className={`tag-chip ${url.includes("managebac") ? "active" : ""}`}
              onClick={() => go("https://www.managebac.com")}
            >
              ManageBac
            </button>
            <button
              className={`tag-chip ${url.includes("drive.google.com") ? "active" : ""}`}
              onClick={() => go("https://drive.google.com")}
            >
              Drive
            </button>
          </div>
        </div>
        <div className="panel browser">
          <div ref={hostRef} style={{ height: "100%" }} />
          {blocked && (
            <div className="block-veil">
              <div>
                <Compass size={42} color="var(--accent)" />
                <h2>Blocked by Focus Lock</h2>
                <p className="muted">Focus Lock only allows your school portal, Google Workspace, and study sites.</p>
                <button className="btn" style={{ marginTop: 14 }} onClick={() => go(workspace.lms.portalUrl || "https://classroom.google.com")}>
                  Return to School Portal
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Universal Webpage Crawl Results Modal */}
      {crawlModal.open && (
        <div className="modal-back" onClick={() => setCrawlModal({ ...crawlModal, open: false })}>
          <div className="panel modal" style={{ width: "min(720px, 95vw)" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Sparkles size={20} color="var(--accent)" />
                <h2 style={{ margin: 0 }}>Webpage Crawl & Academic Grading</h2>
              </div>
              <button className="btn tiny ghost" onClick={() => setCrawlModal({ ...crawlModal, open: false })}>
                Close
              </button>
            </div>
            <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
              {crawlModal.message}
            </p>

            {crawlModal.tasks.length > 0 && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, fontSize: 12 }}>
                  <div style={{ display: "flex", gap: 10 }}>
                    <button
                      className="linkish"
                      style={{ color: "var(--accent)" }}
                      onClick={() => setCrawlModal({ ...crawlModal, selectedIds: new Set(crawlModal.tasks.map((t) => t.id)) })}
                    >
                      Select All ({crawlModal.tasks.length})
                    </button>
                    <span>·</span>
                    <button
                      className="linkish"
                      style={{ color: "var(--muted)" }}
                      onClick={() => setCrawlModal({ ...crawlModal, selectedIds: new Set() })}
                    >
                      Deselect All
                    </button>
                  </div>
                  <span className="muted">
                    {crawlModal.selectedIds.size} of {crawlModal.tasks.length} selected for calendar
                  </span>
                </div>

                <div style={{ maxHeight: 360, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
                  {crawlModal.tasks.map((task) => {
                    const isSelected = crawlModal.selectedIds.has(task.id);
                    return (
                      <div
                        key={task.id}
                        className="task-row"
                        style={{
                          padding: "10px 14px",
                          background: isSelected ? "color-mix(in srgb, var(--accent) 8%, var(--panel))" : "color-mix(in srgb, var(--panel) 40%, transparent)",
                          border: isSelected ? "1px solid var(--accent)" : "1px solid var(--line)",
                          cursor: "pointer"
                        }}
                        onClick={() => {
                          const next = new Set(crawlModal.selectedIds);
                          if (next.has(task.id)) next.delete(task.id);
                          else next.add(task.id);
                          setCrawlModal({ ...crawlModal, selectedIds: next });
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flex: 1 }}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}}
                            style={{ marginTop: 3, cursor: "pointer" }}
                          />
                          <div>
                            <b>{task.title}</b>
                            <div className="muted" style={{ fontSize: 11, display: "flex", gap: 8, marginTop: 4, flexWrap: "wrap", alignItems: "center" }}>
                              <span>{task.subject}</span>
                              <span>·</span>
                              {task.noDueDate || !task.due ? (
                                <span className="pill no-due" style={{ fontSize: 10, padding: "1px 6px" }}>No Due Date</span>
                              ) : (
                                <span>{formatDay(task.due)}</span>
                              )}
                              {task.points && <span>· {task.points} pts</span>}
                              {task.rubricCriterion && (
                                <span style={{ color: "var(--accent)" }}>· {task.rubricCriterion.split(":")[0]}</span>
                              )}
                              <span style={{ color: task.noDueDate ? "var(--muted)" : "var(--accent-2)" }}>
                                · {task.urgencyLabel}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          <span className={`pill diff-${task.difficulty}`}>D{task.difficulty}</span>
                          <span className="muted" style={{ fontSize: 11 }}>{task.lengthMinutes}m</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 16 }}>
              <button
                className="btn ghost tiny"
                onClick={() => {
                  setCrawlModal({ ...crawlModal, open: false });
                  onGoToCalendar();
                }}
              >
                Go to Calendar
              </button>
              <div style={{ display: "flex", gap: 10 }}>
                <button className="btn ghost tiny" onClick={() => setCrawlModal({ ...crawlModal, open: false })}>
                  Cancel
                </button>
                <button
                  className="btn tiny"
                  disabled={crawlModal.selectedIds.size === 0}
                  onClick={commitSelectedTasks}
                >
                  <Plus size={14} style={{ marginRight: 4 }} />
                  Import Selected ({crawlModal.selectedIds.size}) to Calendar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function isStudyUrl(url: string, portal: string) {
  const allow = [
    portal,
    "toddleapp.com",
    "web.toddleapp.com",
    "google.com",
    "accounts.google.com",
    "mail.google.com",
    "classroom.google.com",
    "drive.google.com",
    "calendar.google.com",
    "docs.google.com",
    ...STUDY_PASSAGES.map((s) => s.url),
    ...LMS_OPTIONS.map((l) => l.url)
  ]
    .filter(Boolean)
    .map((u) => {
      try {
        return new URL(u).hostname.replace(/^www\./, "");
      } catch {
        return u;
      }
    });
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return allow.some((a) => a && host.includes(a));
  } catch {
    return false;
  }
}

function FocusFloatingWidget() {
  const [mode, setMode] = useState<"pomodoro" | "timer" | "stopwatch">("pomodoro");
  const [remainingMs, setRemainingMs] = useState(25 * 60 * 1000);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    document.body.style.background = "transparent";
    document.documentElement.style.background = "transparent";
    api()
      .invoke("focus:get")
      .then((state: { mode?: "pomodoro" | "timer" | "stopwatch"; remainingMs?: number; running?: boolean }) => {
        if (!state) return;
        if (state.mode) setMode(state.mode);
        if (typeof state.remainingMs === "number" && (state.remainingMs > 0 || state.mode === "stopwatch" || state.running)) {
          setRemainingMs(state.remainingMs);
        }
        if (typeof state.running === "boolean") setRunning(state.running);
      })
      .catch(() => undefined);

    if (!window.meredian) return;
    return window.meredian.on(
      "focus:tick",
      (state: { mode?: "pomodoro" | "timer" | "stopwatch"; remainingMs?: number; running?: boolean }) => {
        if (state.mode) setMode(state.mode);
        if (typeof state.remainingMs === "number") setRemainingMs(state.remainingMs);
        if (typeof state.running === "boolean") setRunning(state.running);
      }
    );
  }, []);

  const totalSec = Math.floor(Math.max(0, remainingMs) / 1000);
  const mm = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const ss = String(totalSec % 60).padStart(2, "0");
  const modeLabel = mode === "pomodoro" ? "Pomodoro" : mode === "timer" ? "Deep Block" : "Stopwatch";

  function toggleRun() {
    const nextRunning = !running;
    setRunning(nextRunning);
    api()
      .invoke("focus:set", {
        active: true,
        mode,
        remainingMs,
        running: nextRunning
      })
      .catch(() => undefined);
  }

  function resetTimer() {
    const defaultMs = mode === "pomodoro" ? 25 * 60 * 1000 : mode === "timer" ? 50 * 60 * 1000 : 0;
    setRunning(false);
    setRemainingMs(defaultMs);
    api()
      .invoke("focus:set", {
        active: true,
        mode,
        remainingMs: defaultMs,
        running: false
      })
      .catch(() => undefined);
  }

  return (
    <div className="focus-widget-shell">
      <div className="focus-widget-drag">
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Timer size={13} color="var(--accent)" />
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)" }}>
            {modeLabel}
          </span>
        </div>
        <button
          className="linkish focus-widget-nodrag"
          title="Close floating timer"
          onClick={() => api().invoke("focus:close-popout").catch(() => undefined)}
          style={{ padding: 2 }}
        >
          <X size={14} color="var(--muted)" />
        </button>
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ fontSize: 32, fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>
          {mm}:{ss}
        </div>
        <div className="focus-widget-nodrag" style={{ display: "flex", gap: 6 }}>
          <button className="btn tiny" onClick={toggleRun} title={running ? "Pause" : "Start"}>
            {running ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button className="btn tiny ghost" onClick={resetTimer} title="Reset">
            <RotateCw size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

function Focus() {
  const [mode, setMode] = useState<"pomodoro" | "timer" | "stopwatch">("pomodoro");
  const [remaining, setRemaining] = useState(25 * 60);
  const [initialSeconds, setInitialSeconds] = useState(25 * 60);
  const [customMin, setCustomMin] = useState(30);
  const [running, setRunning] = useState(false);
  const [completedWatches, setCompletedWatches] = useState(0);
  const [apps, setApps] = useState("discord.exe, steam.exe, spotify.exe");
  const [sites, setSites] = useState("youtube.com, tiktok.com, instagram.com");
  const [newApp, setNewApp] = useState("");
  const [newSite, setNewSite] = useState("");
  const [enforce, setEnforce] = useState(false);
  const [hits, setHits] = useState<string[]>([]);

  const appList = apps.split(",").map((s) => s.trim()).filter(Boolean);
  const siteList = sites.split(",").map((s) => s.trim()).filter(Boolean);

  function addAppItem() {
    const clean = newApp.trim();
    if (!clean || appList.includes(clean)) return;
    setApps([...appList, clean].join(", "));
    setNewApp("");
  }

  function removeAppItem(item: string) {
    setApps(appList.filter((a) => a !== item).join(", "));
  }

  function addSiteItem() {
    const clean = newSite.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!clean || siteList.includes(clean)) return;
    setSites([...siteList, clean].join(", "));
    setNewSite("");
  }

  function removeSiteItem(item: string) {
    setSites(siteList.filter((s) => s !== item).join(", "));
  }

  function pushFocus(patch: Record<string, unknown>) {
    api()
      .invoke("focus:set", {
        active: true,
        mode,
        remainingMs: remaining * 1000,
        running,
        enforce,
        blockedApps: apps.split(",").map((s) => s.trim()).filter(Boolean),
        blockedSites: sites.split(",").map((s) => s.trim()).filter(Boolean),
        ...patch
      })
      .catch(() => undefined);
  }

  useEffect(() => {
    pushFocus({});
  }, [mode, running, apps, sites, enforce]);

  useEffect(() => {
    if (!window.meredian) return;
    api()
      .invoke("focus:get")
      .then((state: { mode?: "pomodoro" | "timer" | "stopwatch"; remainingMs?: number; running?: boolean }) => {
        if (!state) return;
        if (state.mode) setMode(state.mode);
        if (typeof state.remainingMs === "number" && state.remainingMs >= 0) {
          setRemaining(Math.floor(state.remainingMs / 1000));
        }
        if (typeof state.running === "boolean") setRunning(state.running);
      })
      .catch(() => undefined);

    const offTick = window.meredian.on(
      "focus:tick",
      (state: { mode?: "pomodoro" | "timer" | "stopwatch"; remainingMs: number; running: boolean }) => {
        if (state.mode && state.mode !== mode) setMode(state.mode);
        if (typeof state.remainingMs === "number") {
          setRemaining(Math.floor(state.remainingMs / 1000));
        }
        if (typeof state.running === "boolean" && state.running !== running) {
          if (!state.running && running && state.remainingMs <= 0 && mode !== "stopwatch") {
            setCompletedWatches((c) => c + 1);
            playFocusChime();
          }
          setRunning(state.running);
        }
      }
    );
    const offHit = window.meredian.on("focus:blocked", (data: { apps?: string[] }) => setHits(data.apps || []));
    return () => {
      offTick();
      offHit();
    };
  }, [running, mode]);

  function preset(seconds: number, nextMode: typeof mode) {
    setMode(nextMode);
    setRemaining(seconds);
    setInitialSeconds(seconds);
    setRunning(false);
    pushFocus({ mode: nextMode, remainingMs: seconds * 1000, running: false });
  }

  function resetCurrent() {
    setRunning(false);
    setRemaining(initialSeconds);
    pushFocus({ running: false, remainingMs: initialSeconds * 1000 });
  }

  const mm = String(Math.floor(Math.abs(remaining) / 60)).padStart(2, "0");
  const ss = String(Math.abs(remaining) % 60).padStart(2, "0");
  const ringRadius = 110;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const progress =
    mode === "stopwatch"
      ? (Math.abs(remaining) % 60) / 60
      : initialSeconds > 0
        ? Math.max(0, Math.min(1, remaining / initialSeconds))
        : 0;
  const ringOffset = ringCircumference * (1 - progress);

  return (
    <>
      <div className="topbar">
        <div>
          <span className="kicker" style={{ display: "block", marginBottom: 4 }}>
            Deep Work Session
          </span>
          <h1>Focus Timer</h1>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            className="btn tiny"
            onClick={() => {
              pushFocus({ active: true });
              api().invoke("focus:popout").catch(() => undefined);
            }}
            title="Keep timer visible above Chrome and other apps"
          >
            <ExternalLink size={13} /> Pop Out Floating Timer
          </button>
          <div className="pill" style={{ fontSize: 12, padding: "6px 12px" }}>
            Completed sessions today: <b style={{ color: "var(--accent)", marginLeft: 4 }}>{completedWatches}</b>
          </div>
        </div>
      </div>
      <div className="grid cards">
        <div className="panel card" style={{ textAlign: "center" }}>
          <div className="row" style={{ justifyContent: "center" }}>
            <button className={`btn tiny ${mode === "pomodoro" ? "" : "ghost"}`} onClick={() => preset(25 * 60, "pomodoro")}>
              Pomodoro (25m)
            </button>
            <button className={`btn tiny ${mode === "timer" ? "" : "ghost"}`} onClick={() => preset(50 * 60, "timer")}>
              Deep Block (50m)
            </button>
            <button className={`btn tiny ${mode === "stopwatch" ? "" : "ghost"}`} onClick={() => preset(0, "stopwatch")}>
              Stopwatch
            </button>
          </div>
          <div className={`timer-ring-wrap ${running ? "running" : ""}`}>
            <svg className="timer-ring-svg" viewBox="0 0 248 248">
              <circle className="timer-ring-track" cx="124" cy="124" r={ringRadius} />
              <circle
                className="timer-ring-progress"
                cx="124"
                cy="124"
                r={ringRadius}
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            </svg>
            <div className="timer-ring-center">
              <span className="kicker" style={{ fontSize: 10 }}>
                {running ? "Focusing" : mode === "stopwatch" ? "Stopwatch" : "Ready"}
              </span>
              <div className="timer">
                {mm}:{ss}
              </div>
            </div>
          </div>
          <div className="row" style={{ justifyContent: "center", gap: 10, maxWidth: 320, margin: "0 auto" }}>
            <button
              className="btn"
              style={{ flex: 2 }}
              onClick={() => {
                const next = !running;
                setRunning(next);
                pushFocus({ running: next, remainingMs: remaining * 1000 });
              }}
            >
              {running ? "Pause Timer" : "Start Focus"}
            </button>
            <button className="btn ghost" style={{ flex: 1 }} onClick={resetCurrent}>
              Reset
            </button>
          </div>
          {mode === "timer" && (
            <div style={{ marginTop: 18, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
              <div className="row" style={{ justifyContent: "center", alignItems: "center" }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  Presets:
                </span>
                {[15, 25, 45, 60, 90].map((m) => (
                  <button key={m} className="btn tiny ghost" onClick={() => preset(m * 60, "timer")}>
                    {m}m
                  </button>
                ))}
              </div>
              <div className="row" style={{ justifyContent: "center", alignItems: "center", marginTop: 10, gap: 8 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  Custom minutes:
                </span>
                <input
                  type="number"
                  min="1"
                  max="180"
                  style={{ width: 70, textAlign: "center" }}
                  value={customMin}
                  onChange={(e) => setCustomMin(Math.max(1, Number(e.target.value)))}
                />
                <button className="btn tiny" onClick={() => preset(customMin * 60, "timer")}>
                  Set
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <ShieldCheck size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Blocked Distractions</h3>
            </div>
            <span className="pill">{appList.length + siteList.length} rules</span>
          </div>

          <div className="field" style={{ marginBottom: 18 }}>
            <span>Blocked Windows apps (processes to close)</span>
            <div className="chip-cloud">
              {appList.map((app) => (
                <span key={app} className="blocker-chip">
                  {app}
                  <button type="button" title={`Remove ${app}`} onClick={() => removeAppItem(app)}>
                    ×
                  </button>
                </span>
              ))}
              {appList.length === 0 && <span className="muted" style={{ fontSize: 12 }}>No apps blocked</span>}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                placeholder="e.g. riotclient.exe"
                value={newApp}
                onChange={(e) => setNewApp(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addAppItem()}
                style={{ flex: 1 }}
              />
              <button type="button" className="btn tiny ghost" onClick={addAppItem}>
                <Plus size={13} /> Add App
              </button>
            </div>
          </div>

          <div className="field" style={{ marginBottom: 18 }}>
            <span>Blocked sites in Study Browser</span>
            <div className="chip-cloud">
              {siteList.map((site) => (
                <span key={site} className="blocker-chip">
                  <Globe size={12} color="var(--accent)" />
                  {site}
                  <button type="button" title={`Remove ${site}`} onClick={() => removeSiteItem(site)}>
                    ×
                  </button>
                </span>
              ))}
              {siteList.length === 0 && <span className="muted" style={{ fontSize: 12 }}>No sites blocked</span>}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                placeholder="e.g. reddit.com"
                value={newSite}
                onChange={(e) => setNewSite(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addSiteItem()}
                style={{ flex: 1 }}
              />
              <button type="button" className="btn tiny ghost" onClick={addSiteItem}>
                <Plus size={13} /> Add Site
              </button>
            </div>
          </div>

          <label className={`toggle-row ${enforce ? "on" : ""}`}>
            <div>
              <b style={{ fontSize: 13, display: "block" }}>Enforce App Blocker</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Automatically close blocked Windows apps while a focus timer is running
              </span>
            </div>
            <div className="toggle-switch" />
            <input type="checkbox" checked={enforce} onChange={(e) => setEnforce(e.target.checked)} />
          </label>
          {hits.length > 0 && <p className="error" style={{ marginTop: 10 }}>Blocked processes detected: {hits.join(", ")}</p>}
        </div>
      </div>
    </>
  );
}

function CalendarView({
  workspace,
  onPersist,
  onNavigateToPassage
}: {
  workspace: Workspace;
  onPersist: (w: Workspace) => void;
  onNavigateToPassage: (url?: string) => void;
}) {
  const [cursor, setCursor] = useState(new Date());
  const [viewMode, setViewMode] = useState<"month" | "list">("month");
  const [openAdd, setOpenAdd] = useState(false);
  const [openGmailImport, setOpenGmailImport] = useState(false);
  const [openWebpageModal, setOpenWebpageModal] = useState(false);
  const [webpagePasteText, setWebpagePasteText] = useState("");
  const [gmailText, setGmailText] = useState("");
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [listFilter, setListFilter] = useState<"all" | "pending" | "nodue" | "done">("pending");
  const [sourceFilter, setSourceFilter] = useState<string>("all");

  const [draft, setDraft] = useState<Partial<Task>>({
    title: "",
    subject: "",
    due: toInputDate(new Date().toISOString()),
    noDueDate: false,
    difficulty: 3,
    lengthMinutes: 45,
    source: "lms",
    notes: "",
    points: "",
    rubricCriterion: "",
    targetGrade: ""
  });

  const days = monthMatrix(cursor);
  const datedTasks = workspace.tasks.filter((t) => !t.noDueDate && isValidDate(t.due));
  const undatedTasks = workspace.tasks.filter((t) => t.noDueDate || !t.due || !isValidDate(t.due));

  function saveTask() {
    const hasValidDue = Boolean(!draft.noDueDate && draft.due && isValidDate(draft.due));
    const isNoDue = !hasValidDue;
    const evalResult = rateAcademicDifficultyAndGrade(draft.title || "", draft.notes || "", draft.points);

    const task: Task = {
      id: uid("task"),
      title: draft.title || "Untitled Assignment",
      subject: draft.subject || "General",
      due: hasValidDue ? new Date(draft.due!).toISOString() : "",
      noDueDate: isNoDue,
      difficulty: Number(draft.difficulty || evalResult.difficulty || 3),
      lengthMinutes: Number(draft.lengthMinutes || evalResult.lengthMinutes || 45),
      source: (draft.source as Task["source"]) || "lms",
      notes: draft.notes || "",
      points: draft.points || evalResult.points,
      gradeType: draft.gradeType || evalResult.gradeType,
      rubricCriterion: draft.rubricCriterion || evalResult.rubricCriteria,
      targetGrade: draft.targetGrade || evalResult.suggestedTarget,
      done: false
    };
    onPersist({ ...workspace, tasks: [...workspace.tasks, task] });
    setOpenAdd(false);
    setDraft({
      title: "",
      subject: "",
      due: toInputDate(new Date().toISOString()),
      noDueDate: false,
      difficulty: 3,
      lengthMinutes: 45,
      source: "lms",
      notes: "",
      points: "",
      rubricCriterion: "",
      targetGrade: "",
      gradeType: ""
    });
  }

  function updateSelectedTask(updated: Task) {
    onPersist({
      ...workspace,
      tasks: workspace.tasks.map((t) => (t.id === updated.id ? updated : t))
    });
    setSelectedTask(updated);
  }

  function deleteTask(id: string) {
    onPersist({
      ...workspace,
      tasks: workspace.tasks.filter((t) => t.id !== id)
    });
    setSelectedTask(null);
  }

  async function importFile(text: string, name: string) {
    try {
      const pieces = name.endsWith(".ics") ? parseIcs(text) : name.endsWith(".csv") ? parseCsv(text) : JSON.parse(text);
      const list = Array.isArray(pieces) ? pieces : pieces.assignments || [];
      const tasks: Task[] = list.map((item: any) => {
        const isNoDue = Boolean(item.noDueDate || !item.due || !isValidDate(item.due));
        const evalResult = rateAcademicDifficultyAndGrade(item.title || "", item.notes || "", item.points);
        return {
          id: uid("lms"),
          title: item.title || "Imported task",
          subject: item.subject || "School",
          due: isNoDue ? "" : new Date(item.due).toISOString(),
          noDueDate: isNoDue,
          difficulty: Number(item.difficulty || evalResult.difficulty || 3),
          lengthMinutes: Number(item.lengthMinutes || evalResult.lengthMinutes || 60),
          source: item.source || "lms",
          notes: item.notes || "Imported into Meredian",
          points: item.points || evalResult.points,
          rubricCriterion: item.rubricCriterion || evalResult.rubricCriteria,
          gradeType: item.gradeType || evalResult.gradeType,
          targetGrade: item.targetGrade || evalResult.suggestedTarget,
          done: false
        };
      });
      onPersist({ ...workspace, tasks: [...workspace.tasks, ...tasks] });
    } catch {
      /* ignore malformed import file */
    }
  }

  function importGmailAnnouncements() {
    if (!gmailText.trim()) return;
    const extracted = parseGmailText(gmailText);
    const tasks: Task[] = extracted.map((item) => ({
      id: uid("gmail"),
      title: item.title || "School Gmail Assignment",
      subject: item.subject || "School Gmail",
      due: item.due || "",
      noDueDate: Boolean(item.noDueDate || !item.due),
      difficulty: item.difficulty || 3,
      lengthMinutes: item.lengthMinutes || 60,
      source: "gmail",
      notes: item.notes || "Imported from School Gmail",
      points: item.points,
      gradeType: item.gradeType,
      rubricCriterion: item.rubricCriterion,
      targetGrade: item.targetGrade,
      done: false
    }));
    onPersist({ ...workspace, tasks: [...workspace.tasks, ...tasks] });
    setGmailText("");
    setOpenGmailImport(false);
  }

  function importPastedWebpage() {
    if (!webpagePasteText.trim()) return;
    const extracted = parseGmailText(webpagePasteText);
    const ranked = rankAndEnrichWebTasks(
      extracted.map((e) => ({
        title: e.title || "School Task",
        subject: e.subject || "Webpage",
        due: e.due,
        noDueDate: e.noDueDate,
        notes: e.notes,
        points: e.points,
        done: false
      })),
      "Pasted Coursework"
    );
    const existingTitles = new Set(workspace.tasks.map((t) => t.title.toLowerCase().trim()));
    const newTasks = ranked.filter((t) => !existingTitles.has(t.title.toLowerCase().trim()));
    onPersist({ ...workspace, tasks: [...workspace.tasks, ...newTasks] });
    setWebpagePasteText("");
    setOpenWebpageModal(false);
  }

  async function fromDownloads() {
    const found = await api().invoke("files:pick-downloads");
    const tasks: Task[] = (found || []).map((item: any) => {
      const isNoDue = !item.due || !isValidDate(item.due);
      const evalResult = rateAcademicDifficultyAndGrade(item.title || "", item.filePath || "");
      return {
        id: uid("dl"),
        title: item.title,
        subject: "Downloads",
        due: isNoDue ? "" : new Date(item.due).toISOString(),
        noDueDate: isNoDue,
        difficulty: evalResult.difficulty || 3,
        lengthMinutes: evalResult.lengthMinutes || 60,
        source: "download",
        notes: item.filePath,
        points: evalResult.points,
        gradeType: evalResult.gradeType,
        rubricCriterion: evalResult.rubricCriteria,
        done: false
      };
    });
    onPersist({ ...workspace, tasks: [...workspace.tasks, ...tasks] });
  }

  const filteredTasks = workspace.tasks
    .filter((t) => {
      if (listFilter === "pending") return !t.done;
      if (listFilter === "nodue") return !t.done && (t.noDueDate || !t.due || !isValidDate(t.due));
      if (listFilter === "done") return t.done;
      return true;
    })
    .filter((t) => {
      if (sourceFilter === "all") return true;
      return t.source === sourceFilter;
    })
    .sort((a, b) => {
      const aDated = !a.noDueDate && isValidDate(a.due);
      const bDated = !b.noDueDate && isValidDate(b.due);
      if (aDated && bDated) return +new Date(a.due) - +new Date(b.due);
      if (aDated) return -1;
      if (bDated) return 1;
      return (b.difficulty || 3) - (a.difficulty || 3);
    });

  return (
    <>
      <div className="topbar">
        <div>
          <p className="kicker">
            {cursor.toLocaleString(undefined, { month: "long", year: "numeric" })} · {workspace.tasks.length} total assignments ({undatedTasks.length} undated)
          </p>
          <h1>Calendar</h1>
        </div>
        <div className="row" style={{ flex: "0 0 auto", gap: 8, alignItems: "center" }}>
          <div className="tabs">
            <button className={viewMode === "month" ? "active" : ""} onClick={() => setViewMode("month")}>
              <LayoutGrid size={14} style={{ marginRight: 4 }} /> Month
            </button>
            <button className={viewMode === "list" ? "active" : ""} onClick={() => setViewMode("list")}>
              <List size={14} style={{ marginRight: 4 }} /> List View
            </button>
          </div>
          {viewMode === "month" && (
            <>
              <button className="btn ghost tiny" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
                Prev
              </button>
              <button className="btn ghost tiny" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
                Next
              </button>
            </>
          )}
          <button className="btn tiny ghost" onClick={() => onNavigateToPassage()}>
            <Globe size={14} style={{ marginRight: 4 }} /> Crawl Webpages
          </button>
          <button className="btn tiny ghost" onClick={() => setOpenWebpageModal(true)}>
            <Sparkles size={14} style={{ marginRight: 4 }} /> Paste & Grade
          </button>
          <button className="btn tiny ghost" onClick={() => setOpenGmailImport(true)}>
            <Mail size={14} style={{ marginRight: 4 }} /> Import Gmail
          </button>
          <button className="btn tiny" onClick={() => setOpenAdd(true)}>
            <Plus size={14} style={{ marginRight: 4 }} /> Add Task
          </button>
        </div>
      </div>

      <div className="panel card" style={{ marginBottom: 12, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <button className="btn tiny ghost" onClick={() => onNavigateToPassage()}>
          <Sparkles size={13} style={{ marginRight: 4 }} /> Live Crawl in Browser
        </button>
        <label className="btn tiny ghost" style={{ cursor: "pointer" }}>
          Import Calendar (ICS / CSV / JSON)
          <input
            type="file"
            accept=".ics,.csv,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              await importFile(await file.text(), file.name.toLowerCase());
              e.target.value = "";
            }}
          />
        </label>
        <button className="btn tiny ghost" onClick={fromDownloads}>
          Analyze School Downloads
        </button>
        <span className="muted" style={{ fontSize: 13 }}>
          Click any assignment to inspect rubric grading, set target marks, or mark complete.
        </span>
      </div>

      {viewMode === "month" ? (
        <>
          <div className="calendar">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d} className="muted" style={{ fontWeight: 600, paddingBottom: 4 }}>
                {d}
              </div>
            ))}
            {days.map((day) => {
              const items = datedTasks.filter((t) => sameDay(new Date(t.due), day));
              return (
                <div
                  key={day.toISOString()}
                  className={`cal-cell ${day.getMonth() === cursor.getMonth() ? "" : "out"} ${sameDay(day, new Date()) ? "today" : ""}`}
                  onClick={() => {
                    if (items.length > 0) setSelectedTask(items[0]);
                    else {
                      setDraft({
                        ...draft,
                        due: toInputDate(day.toISOString()),
                        noDueDate: false
                      });
                      setOpenAdd(true);
                    }
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <b>{day.getDate()}</b>
                    {items.length > 0 && (
                      <span className="muted" style={{ fontSize: 10 }}>{items.length}</span>
                    )}
                  </div>
                  {items.slice(0, 3).map((t) => (
                    <span
                      key={t.id}
                      className={`chip diff-${t.difficulty}`}
                      style={{ textDecoration: t.done ? "line-through" : "none", opacity: t.done ? 0.6 : 1 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTask(t);
                      }}
                      title={`${t.title} (${t.subject}) · D${t.difficulty}${t.points ? ` · ${t.points} pts` : ""}`}
                    >
                      {t.title}
                    </span>
                  ))}
                  {items.length > 3 && (
                    <span className="muted" style={{ fontSize: 10, display: "block", marginTop: 2 }}>
                      +{items.length - 3} more
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Undated & Flexible Tasks Drawer */}
          {undatedTasks.length > 0 && (
            <div className="undated-drawer">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <CalendarDays size={16} color="var(--muted)" />
                  <b>No Due Date / Ongoing Assignments ({undatedTasks.length})</b>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>
                  These tasks have no deadline and are kept out of urgent alerts · Click to set a date or edit
                </span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 8 }}>
                {undatedTasks.map((t) => (
                  <div
                    key={t.id}
                    className="task-row"
                    style={{ margin: 0, cursor: "pointer", background: "color-mix(in srgb, var(--panel) 50%, transparent)" }}
                    onClick={() => setSelectedTask(t)}
                  >
                    <div style={{ overflow: "hidden", flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button
                          className="linkish"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPersist({
                              ...workspace,
                              tasks: workspace.tasks.map((item) => (item.id === t.id ? { ...item, done: !item.done } : item))
                            });
                          }}
                        >
                          {t.done ? <CheckCircle2 size={16} color="var(--ok)" /> : <Circle size={16} color="var(--muted)" />}
                        </button>
                        <b
                          style={{
                            fontSize: 13,
                            textDecoration: t.done ? "line-through" : "none",
                            textOverflow: "ellipsis",
                            overflow: "hidden",
                            whiteSpace: "nowrap"
                          }}
                        >
                          {t.title}
                        </b>
                      </div>
                      <div className="muted" style={{ fontSize: 11, display: "flex", gap: 6, marginTop: 4, alignItems: "center" }}>
                        <span>{t.subject}</span>
                        {t.points && <span>· {t.points} pts</span>}
                        {t.rubricCriterion && (
                          <span style={{ color: "var(--accent)" }}>· {t.rubricCriterion.split(":")[0]}</span>
                        )}
                        <span className="pill no-due" style={{ fontSize: 9, padding: "1px 5px" }}>No Due Date</span>
                      </div>
                    </div>
                    <span className={`pill diff-${t.difficulty}`}>D{t.difficulty}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="panel card">
          <div style={{ display: "flex", gap: 12, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
            <div className="tabs">
              <button className={listFilter === "pending" ? "active" : ""} onClick={() => setListFilter("pending")}>
                Pending ({workspace.tasks.filter((t) => !t.done).length})
              </button>
              <button className={listFilter === "nodue" ? "active" : ""} onClick={() => setListFilter("nodue")}>
                No Due Date ({undatedTasks.filter((t) => !t.done).length})
              </button>
              <button className={listFilter === "done" ? "active" : ""} onClick={() => setListFilter("done")}>
                Done ({workspace.tasks.filter((t) => t.done).length})
              </button>
              <button className={listFilter === "all" ? "active" : ""} onClick={() => setListFilter("all")}>
                All ({workspace.tasks.length})
              </button>
            </div>
            <select value={sourceFilter} style={{ width: "auto" }} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="all">All Sources</option>
              <option value="lms">LMS Portals (Toddle, Canvas, etc.)</option>
              <option value="gmail">School Gmail / Classroom</option>
              <option value="revision">Revision Blocks</option>
              <option value="download">Downloads</option>
              <option value="personal">Personal Tasks</option>
            </select>
          </div>
          {filteredTasks.length === 0 && <p className="muted">No matching tasks found.</p>}
          {filteredTasks.map((task) => (
            <div className="task-row" key={task.id} style={{ cursor: "pointer" }} onClick={() => setSelectedTask(task)}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1 }}>
                <button
                  className="linkish"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPersist({
                      ...workspace,
                      tasks: workspace.tasks.map((t) => (t.id === task.id ? { ...t, done: !t.done } : t))
                    });
                  }}
                >
                  {task.done ? <CheckCircle2 size={18} color="var(--ok)" /> : <Circle size={18} color="var(--muted)" />}
                </button>
                <div style={{ flex: 1 }}>
                  <b style={{ textDecoration: task.done ? "line-through" : "none" }}>{task.title}</b>
                  <div className="muted" style={{ fontSize: 12, display: "flex", gap: 8, marginTop: 3, flexWrap: "wrap", alignItems: "center" }}>
                    <span>{task.subject}</span>
                    <span>·</span>
                    {task.noDueDate || !task.due ? (
                      <span className="pill no-due" style={{ fontSize: 10, padding: "1px 6px" }}>No Due Date</span>
                    ) : (
                      <span>
                        {formatDay(task.due)} {formatTime(task.due)}
                      </span>
                    )}
                    {task.points && <span>· {task.points} pts</span>}
                    {task.rubricCriterion && (
                      <span style={{ color: "var(--accent)" }}>· {task.rubricCriterion.split(":")[0]}</span>
                    )}
                    <span className={`pill-source source-${task.source || "personal"}`}>
                      {task.source === "lms" ? "LMS" : task.source === "gmail" ? "Gmail" : task.source}
                    </span>
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className={`pill diff-${task.difficulty}`}>D{task.difficulty}</span>
                <button
                  className="btn tiny danger ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteTask(task.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Webpage Paste & Quick Grade Modal */}
      {openWebpageModal && (
        <div className="modal-back" onClick={() => setOpenWebpageModal(false)}>
          <div className="panel modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <Sparkles size={20} color="var(--accent)" />
              <h2 style={{ margin: 0 }}>Paste & Grade Webpage Coursework</h2>
            </div>
            <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
              Paste syllabus text, assignment listings, or copied instructions from any school portal (Classroom, Toddle, Canvas, ManageBac). Meredian parses deadlines, evaluates difficulty (D1–D5), and extracts point values.
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ padding: 14, borderRadius: 12, border: "1px solid var(--line)", background: "color-mix(in srgb, var(--accent) 8%, transparent)" }}>
                <b style={{ fontSize: 14 }}>Live Crawl in Study Browser</b>
                <p className="muted" style={{ fontSize: 12, margin: "4px 0 10px" }}>
                  Or open any school portal inside Study Browser and click "Crawl Assignments" to extract automatically.
                </p>
                <button
                  className="btn tiny"
                  onClick={() => {
                    setOpenWebpageModal(false);
                    onNavigateToPassage();
                  }}
                >
                  Open Study Browser
                </button>
              </div>

              <div style={{ padding: 14, borderRadius: 12, border: "1px solid var(--line)" }}>
                <b style={{ fontSize: 14 }}>Paste Webpage Text or Assignment Digest</b>
                <p className="muted" style={{ fontSize: 12, margin: "4px 0 8px" }}>
                  Paste assignments copied from your dashboard:
                </p>
                <textarea
                  style={{ minHeight: 110 }}
                  placeholder="Paste copied assignments, e.g.:&#10;[DP Biology] Internal Assessment First Draft due 28 Nov (100 pts)&#10;Math SL - Calculus Problem Set 3 due Tomorrow at 5pm&#10;English Criterion B Essay - No due date"
                  value={webpagePasteText}
                  onChange={(e) => setWebpagePasteText(e.target.value)}
                />
                <button className="btn tiny ghost" style={{ marginTop: 8 }} onClick={importPastedWebpage}>
                  Evaluate, Grade & Add to Calendar
                </button>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
              <button className="btn ghost tiny" onClick={() => setOpenWebpageModal(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task Detail / Edit Modal */}
      {selectedTask && (
        <div className="modal-back" onClick={() => setSelectedTask(null)}>
          <div className="panel modal" style={{ width: "min(620px, 94vw)" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0 }}>Assignment Details</h2>
                <span className="muted" style={{ fontSize: 12 }}>
                  Academic difficulty D{selectedTask.difficulty || 3} · {selectedTask.lengthMinutes || 45} min estimated
                </span>
              </div>
              <button
                className={`btn tiny ${selectedTask.done ? "ghost" : ""}`}
                onClick={() => updateSelectedTask({ ...selectedTask, done: !selectedTask.done })}
              >
                {selectedTask.done ? "Mark Incomplete" : "Mark Done"}
              </button>
            </div>

            <label className="field">
              <span>Title</span>
              <input
                value={selectedTask.title}
                onChange={(e) => updateSelectedTask({ ...selectedTask, title: e.target.value })}
              />
            </label>

            <div className="row">
              <label className="field">
                <span>Subject</span>
                <input
                  value={selectedTask.subject}
                  onChange={(e) => updateSelectedTask({ ...selectedTask, subject: e.target.value })}
                />
              </label>

              <div className="field" style={{ flex: 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>Due Date & Time</span>
                  <label style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer", color: "var(--muted)" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedTask.noDueDate || !selectedTask.due)}
                      onChange={(e) => {
                        const isNoDue = e.target.checked;
                        updateSelectedTask({
                          ...selectedTask,
                          noDueDate: isNoDue,
                          due: isNoDue ? "" : new Date().toISOString()
                        });
                      }}
                    />
                    No Due Date
                  </label>
                </div>
                {!selectedTask.noDueDate && selectedTask.due ? (
                  <input
                    type="datetime-local"
                    value={toInputDate(selectedTask.due)}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) {
                        updateSelectedTask({ ...selectedTask, noDueDate: true, due: "" });
                        return;
                      }
                      const parsed = new Date(val);
                      if (!Number.isNaN(parsed.getTime())) {
                        updateSelectedTask({ ...selectedTask, due: parsed.toISOString(), noDueDate: false });
                      }
                    }}
                  />
                ) : (
                  <div style={{ padding: "8px 12px", borderRadius: 10, background: "color-mix(in srgb, var(--muted) 12%, transparent)", color: "var(--muted)", fontSize: 12 }}>
                    No deadline specified (Flexible / Open-ended).
                  </div>
                )}
              </div>
            </div>

            {/* Academic Grading & Rubric Assessment Panel */}
            <div className="rubric-box">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <b style={{ fontSize: 13, color: "var(--accent)" }}>Academic Grading & Rubric Standard</b>
                <span className="pill diff-3" style={{ fontSize: 11 }}>{selectedTask.gradeType || "Standard Assignment"}</span>
              </div>
              <div className="row" style={{ gap: 10, marginBottom: 8 }}>
                <label className="field" style={{ margin: 0 }}>
                  <span style={{ fontSize: 11 }}>Marks / Point Value</span>
                  <input
                    placeholder="e.g. 100, 50, 8"
                    value={selectedTask.points ?? ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      const evalResult = rateAcademicDifficultyAndGrade(selectedTask.title, selectedTask.notes || "", val);
                      updateSelectedTask({
                        ...selectedTask,
                        points: val,
                        difficulty: evalResult.difficulty,
                        lengthMinutes: evalResult.lengthMinutes,
                        gradeType: evalResult.gradeType
                      });
                    }}
                  />
                </label>
                <label className="field" style={{ margin: 0 }}>
                  <span style={{ fontSize: 11 }}>Target Grade / Goal</span>
                  <input
                    placeholder="e.g. IB 7, A*, 95%"
                    value={selectedTask.targetGrade || ""}
                    onChange={(e) => updateSelectedTask({ ...selectedTask, targetGrade: e.target.value })}
                  />
                </label>
              </div>
              <label className="field" style={{ margin: 0 }}>
                <span style={{ fontSize: 11 }}>Rubric Criteria Strand</span>
                <select
                  value={selectedTask.rubricCriterion || ""}
                  onChange={(e) => updateSelectedTask({ ...selectedTask, rubricCriterion: e.target.value })}
                >
                  <option value="">General Academic Rubric</option>
                  <option value="Criterion A: Knowing & Understanding">Criterion A: Knowing & Understanding</option>
                  <option value="Criterion B: Inquiring & Designing">Criterion B: Inquiring & Designing</option>
                  <option value="Criterion C: Processing & Evaluating">Criterion C: Processing & Evaluating</option>
                  <option value="Criterion D: Reflecting & Applying">Criterion D: Reflecting & Applying</option>
                  <option value="IB IA Component (20-25% Final Grade)">IB Internal Assessment (IA)</option>
                  <option value="Extended Essay (4,000 words core)">Extended Essay (EE)</option>
                  <option value="TOK Matrix Component">Theory of Knowledge (TOK)</option>
                  <option value="Summative Examination">Summative Examination / Paper</option>
                  <option value="Formative Practice">Formative Practice</option>
                </select>
              </label>
            </div>

            <div className="row">
              <label className="field">
                <span>Difficulty (1-5)</span>
                <div className="stars">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      className={n <= (selectedTask.difficulty || 3) ? "on" : ""}
                      onClick={() => updateSelectedTask({ ...selectedTask, difficulty: n })}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </label>
              <label className="field">
                <span>Length (minutes)</span>
                <input
                  type="number"
                  value={selectedTask.lengthMinutes}
                  onChange={(e) => updateSelectedTask({ ...selectedTask, lengthMinutes: Number(e.target.value) })}
                />
              </label>
            </div>

            <label className="field">
              <span>Notes & Instructions</span>
              <textarea
                value={selectedTask.notes}
                onChange={(e) => updateSelectedTask({ ...selectedTask, notes: e.target.value })}
              />
            </label>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
              <button className="btn tiny danger ghost" onClick={() => deleteTask(selectedTask.id)}>
                <Trash2 size={14} style={{ marginRight: 4 }} /> Delete Assignment
              </button>
              <button className="btn tiny" onClick={() => setSelectedTask(null)}>
                Save & Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Task Modal */}
      {openAdd && (
        <div className="modal-back" onClick={() => setOpenAdd(false)}>
          <div className="panel modal" style={{ width: "min(600px, 94vw)" }} onClick={(e) => e.stopPropagation()}>
            <h2>Add a Task</h2>
            <label className="field">
              <span>Title</span>
              <input
                placeholder="Assignment name (e.g. Physics Lab Report, Math Homework 4)"
                value={draft.title}
                onChange={(e) => {
                  const title = e.target.value;
                  const evalResult = rateAcademicDifficultyAndGrade(title, draft.notes || "", draft.points);
                  setDraft({
                    ...draft,
                    title,
                    difficulty: evalResult.difficulty,
                    lengthMinutes: evalResult.lengthMinutes,
                    gradeType: evalResult.gradeType,
                    rubricCriterion: evalResult.rubricCriteria || draft.rubricCriterion,
                    targetGrade: evalResult.suggestedTarget || draft.targetGrade
                  });
                }}
              />
            </label>

            <div className="row">
              <label className="field">
                <span>Subject</span>
                <input
                  placeholder="e.g. IB Physics HL, AP Calculus"
                  value={draft.subject}
                  onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                />
              </label>

              <div className="field" style={{ flex: 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>Due Date</span>
                  <label style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer", color: "var(--muted)" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.noDueDate)}
                      onChange={(e) => setDraft({ ...draft, noDueDate: e.target.checked })}
                    />
                    No Due Date
                  </label>
                </div>
                {!draft.noDueDate ? (
                  <input
                    type="datetime-local"
                    value={toInputDate(draft.due)}
                    onChange={(e) => setDraft({ ...draft, due: e.target.value })}
                  />
                ) : (
                  <div style={{ padding: "8px 12px", borderRadius: 10, background: "color-mix(in srgb, var(--muted) 12%, transparent)", color: "var(--muted)", fontSize: 12 }}>
                    Open-ended assignment (No deadline).
                  </div>
                )}
              </div>
            </div>

            <div className="row">
              <label className="field">
                <span>Points / Marks Value</span>
                <input
                  placeholder="e.g. 100, 50, 8"
                  value={draft.points ?? ""}
                  onChange={(e) => {
                    const points = e.target.value;
                    const evalResult = rateAcademicDifficultyAndGrade(draft.title || "", draft.notes || "", points);
                    setDraft({
                      ...draft,
                      points,
                      difficulty: evalResult.difficulty,
                      lengthMinutes: evalResult.lengthMinutes,
                      gradeType: evalResult.gradeType
                    });
                  }}
                />
              </label>

              <label className="field">
                <span>Rubric Criteria</span>
                <select
                  value={draft.rubricCriterion || ""}
                  onChange={(e) => setDraft({ ...draft, rubricCriterion: e.target.value })}
                >
                  <option value="">General Standard</option>
                  <option value="Criterion A: Knowing & Understanding">Criterion A: Knowing & Understanding</option>
                  <option value="Criterion B: Inquiring & Designing">Criterion B: Inquiring & Designing</option>
                  <option value="Criterion C: Processing & Evaluating">Criterion C: Processing & Evaluating</option>
                  <option value="Criterion D: Reflecting & Applying">Criterion D: Reflecting & Applying</option>
                  <option value="IB IA Component (20-25% Final Grade)">IB Internal Assessment (IA)</option>
                  <option value="Extended Essay (4,000 words core)">Extended Essay (EE)</option>
                  <option value="TOK Matrix Component">Theory of Knowledge (TOK)</option>
                </select>
              </label>
            </div>

            <div className="row">
              <label className="field">
                <span>Difficulty (1-5)</span>
                <div className="stars">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      className={n <= (draft.difficulty || 3) ? "on" : ""}
                      onClick={() => setDraft({ ...draft, difficulty: n })}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </label>
              <label className="field">
                <span>Length (minutes)</span>
                <input
                  type="number"
                  value={draft.lengthMinutes}
                  onChange={(e) => setDraft({ ...draft, lengthMinutes: Number(e.target.value) })}
                />
              </label>
            </div>

            <div className="row">
              <label className="field">
                <span>Source</span>
                <select
                  value={draft.source}
                  onChange={(e) => setDraft({ ...draft, source: e.target.value as Task["source"] })}
                >
                  <option value="lms">LMS (Classroom, Toddle, Canvas)</option>
                  <option value="gmail">School Gmail</option>
                  <option value="personal">Personal Task</option>
                  <option value="revision">Revision Block</option>
                </select>
              </label>
            </div>

            <label className="field">
              <span>Notes</span>
              <textarea
                placeholder="Details, submission links, rubric instructions"
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>

            <button className="btn" style={{ width: "100%" }} onClick={saveTask}>
              Add to Calendar
            </button>
          </div>
        </div>
      )}

      {/* Import from School Gmail Modal */}
      {openGmailImport && (
        <div className="modal-back" onClick={() => setOpenGmailImport(false)}>
          <div className="panel modal" onClick={(e) => e.stopPropagation()}>
            <h2>Import from School Gmail / Google Classroom</h2>
            <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
              Paste an assignment email, teacher notification, or Google Classroom announcement digest below. Meredian
              will parse deadlines, subjects, and instructions directly into calendar tasks.
            </p>
            <label className="field">
              <span>Paste Email Content or Announcement Text</span>
              <textarea
                style={{ minHeight: 160 }}
                placeholder={
                  "Example:\n[Math] Calculus Problem Set 4 due Oct 14 at 11:59pm\nPhysics Lab Report - Due: Friday 4pm\nHistory Cold War DBQ due by 2026-11-20"
                }
                value={gmailText}
                onChange={(e) => setGmailText(e.target.value)}
              />
            </label>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn ghost" onClick={() => setOpenGmailImport(false)}>
                Cancel
              </button>
              <button className="btn" onClick={importGmailAnnouncements}>
                Parse & Add to Calendar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Revision({
  user,
  workspace,
  onPersist
}: {
  user: User;
  workspace: Workspace;
  onPersist: (w: Workspace) => void;
}) {
  const [patterns, setPatterns] = useState<Pattern[]>([]);
  const [patternId, setPatternId] = useState("");
  const [paperHtml, setPaperHtml] = useState("");
  const [error, setError] = useState("");
  const [selectedPaperId, setSelectedPaperId] = useState<string>("");
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const curriculum = workspace.curriculum;

  useEffect(() => {
    api()
      .invoke("patterns:list")
      .then((list: Pattern[]) => {
        setPatterns(list || []);
        if (list?.[0]) setPatternId(list[0].id);
      })
      .catch(() => undefined);
  }, []);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setError("");
    const incoming = await Promise.all(
      [...list].map(async (file) => ({
        name: file.name,
        size: file.size,
        data: await fileToBase64(file)
      }))
    );
    try {
      const files = await api().invoke("files:save", incoming);
      onPersist({ ...workspace, files });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    }
  }

  function makePaper() {
    const pattern = patterns.find((p) => p.id === patternId);
    if (!pattern) return;
    const html = generatePaper(pattern, workspace.files, curriculum.notes, user.name);
    setPaperHtml(html);
    const newPaper = {
      id: uid("paper"),
      title: `${pattern.title} (${new Date().toLocaleDateString()})`,
      createdAt: new Date().toISOString(),
      html
    };
    setSelectedPaperId(newPaper.id);
    onPersist({
      ...workspace,
      papers: [newPaper, ...workspace.papers]
    });
  }

  function printPaper() {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.focus();
      iframeRef.current.contentWindow.print();
    }
  }

  function loadSavedPaper(paper: (typeof workspace.papers)[0]) {
    setSelectedPaperId(paper.id);
    setPaperHtml(paper.html);
  }

  function deleteSavedPaper(id: string) {
    const remaining = workspace.papers.filter((p) => p.id !== id);
    onPersist({ ...workspace, papers: remaining });
    if (selectedPaperId === id) {
      setPaperHtml(remaining[0]?.html || "");
      setSelectedPaperId(remaining[0]?.id || "");
    }
  }

  function reschedule() {
    onPersist({ ...workspace, tasks: rescheduleFromCurriculum(curriculum, workspace.tasks) });
  }

  return (
    <>
      <div className="topbar">
        <div>
          <span className="kicker" style={{ display: "block", marginBottom: 4 }}>
            Exam & Study Studio
          </span>
          <h1>Revision</h1>
        </div>
        {paperHtml && (
          <button className="btn tiny" onClick={printPaper}>
            <Printer size={14} /> Print / Export PDF
          </button>
        )}
      </div>
      <div className="grid two">
        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <Upload size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Notes & Syllabus</h3>
            </div>
            <span className="pill">{(workspace.files || []).length} / 30 files</span>
          </div>
          <div className="drop">
            <div className="drop-icon">
              <Upload size={18} />
            </div>
            <b style={{ display: "block", fontSize: 13, marginBottom: 4 }}>Drop study materials here or click to browse</b>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              Supports PDF, Word (.docx), Markdown (.md), and text files
            </p>
            <input type="file" multiple accept=".pdf,.docx,.txt,.md" onChange={(e) => upload(e.target.files)} />
          </div>
          <p className="error">{error}</p>
          <div className="file-list" style={{ marginTop: 12 }}>
            {(workspace.files || []).length === 0 && (
              <div className="empty-state" style={{ padding: "18px 14px" }}>
                <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                  No notes uploaded yet. Add syllabus docs or class notes to tailor generated papers.
                </p>
              </div>
            )}
            {(workspace.files || []).map((file) => (
              <div className="file-item" key={file.id}>
                <div>
                  <b>{file.name}</b>
                  <div className="muted" style={{ fontSize: 11 }}>
                    {Math.round(file.size / 1024)} KB · {file.extracted ? `${file.extracted.length} chars extracted` : "Ready"}
                  </div>
                </div>
                <button
                  className="btn tiny ghost danger"
                  onClick={async () => {
                    const files = await api().invoke("files:remove", file.id);
                    onPersist({ ...workspace, files });
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <CalendarDays size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Curriculum & Exam Dates</h3>
            </div>
            <span className="pill">{curriculum.exams.length} exam{curriculum.exams.length === 1 ? "" : "s"}</span>
          </div>
          <label className="field">
            <span>Entire curriculum outline</span>
            <textarea
              value={curriculum.notes}
              onChange={(e) => onPersist({ ...workspace, curriculum: { ...curriculum, notes: e.target.value } })}
              placeholder={"Biology\n- Cell structure and genetics\nMath\n- Differential Calculus"}
            />
          </label>
          <ExamEditor
            exams={curriculum.exams}
            onChange={(exams) => onPersist({ ...workspace, curriculum: { ...curriculum, exams } })}
          />
          <button className="btn" style={{ marginTop: 12, width: "100%" }} onClick={reschedule}>
            Reschedule revision onto the calendar
          </button>
        </div>

        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <FileText size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Paper Pattern</h3>
            </div>
            <span className="pill">Backend .md</span>
          </div>
          <label className="field">
            <span>Select exam format</span>
            <select value={patternId} onChange={(e) => setPatternId(e.target.value)}>
              {patterns.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <pre className="pattern-box">
            {patterns.find((p) => p.id === patternId)?.markdown || "Select a pattern to preview its structure."}
          </pre>
          <button className="btn" style={{ width: "100%" }} onClick={makePaper}>
            <Sparkles size={15} /> Cut a practice paper
          </button>

          {workspace.papers.length > 0 && (
            <div style={{ marginTop: 18, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <History size={14} color="var(--accent)" /> <b>Saved Practice Papers ({workspace.papers.length})</b>
              </div>
              <div style={{ maxHeight: 150, overflow: "auto" }}>
                {workspace.papers.map((p) => (
                  <div key={p.id} className="history-item">
                    <span
                      style={{ cursor: "pointer", color: selectedPaperId === p.id ? "var(--accent)" : "inherit", fontSize: 13 }}
                      onClick={() => loadSavedPaper(p)}
                    >
                      {p.title}
                    </span>
                    <button className="linkish danger" title="Delete paper" onClick={() => deleteSavedPaper(p.id)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <BookOpen size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Generated Practice Paper</h3>
            </div>
            {paperHtml && (
              <button className="btn tiny ghost" onClick={printPaper}>
                <Printer size={13} /> Print / PDF
              </button>
            )}
          </div>
          {paperHtml ? (
            <iframe
              ref={iframeRef}
              title="paper"
              srcDoc={paperHtml}
              className="paper-frame"
            />
          ) : (
            <div className="empty-state" style={{ padding: "48px 20px" }}>
              <div className="empty-state-icon">
                <BookOpen size={20} />
              </div>
              <b style={{ display: "block", fontSize: 14, marginBottom: 6 }}>No paper generated yet</b>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Choose a paper pattern and click <b>Cut a practice paper</b> to generate a formatted exam from your syllabus and notes.
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function ExamEditor({
  exams,
  onChange
}: {
  exams: Workspace["curriculum"]["exams"];
  onChange: (exams: Workspace["curriculum"]["exams"]) => void;
}) {
  const [subject, setSubject] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  return (
    <>
      <div className="exam-editor-grid">
        <input className="box-input" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <input className="box-input" placeholder="Exam title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input className="box-input" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
        <button
          className="btn tiny"
          onClick={() => {
            if (!subject || !date) return;
            const parsed = new Date(date);
            if (Number.isNaN(parsed.getTime())) return;
            onChange([...exams, { id: uid("exam"), subject, title: title || subject, date: parsed.toISOString() }]);
            setSubject("");
            setTitle("");
            setDate("");
          }}
        >
          <Plus size={13} /> Add
        </button>
      </div>
      {exams.map((exam) => (
        <div className="task-row" key={exam.id}>
          <div>
            <b>{exam.subject}</b>
            <div className="muted" style={{ fontSize: 12 }}>
              {exam.title} · {formatDay(exam.date)}
            </div>
          </div>
          <button className="btn tiny ghost danger" onClick={() => onChange(exams.filter((e) => e.id !== exam.id))}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
    </>
  );
}

function Vault({
  user,
  workspace,
  onPersist,
  onLaunchUrl
}: {
  user: User;
  workspace: Workspace;
  onPersist: (w: Workspace) => void;
  onLaunchUrl: (url: string) => void;
}) {
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState({
    lms: "toddle",
    portalUrl: "https://web.toddleapp.com",
    email: user.schoolGmail || user.email,
    password: "",
    label: "Toddle Student Portal"
  });
  const [error, setError] = useState("");

  async function refresh() {
    try {
      setCredentials(await api().invoke("vault:list"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Vault locked.");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function save() {
    if (!form.email || !form.password) {
      setError("Please provide both email/username and password.");
      return;
    }
    const next = [...credentials, { id: uid("cred"), ...form }];
    await api().invoke("vault:save", next);
    setCredentials(next);
    onPersist({ ...workspace, lms: { provider: form.lms, portalUrl: form.portalUrl } });
    setForm({
      lms: "toddle",
      portalUrl: "https://web.toddleapp.com",
      email: user.schoolGmail || user.email,
      password: "",
      label: "Toddle"
    });
    setError("");
  }

  function toggleReveal(id: string) {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <>
      <div className="topbar">
        <div>
          <span className="kicker" style={{ display: "block", marginBottom: 4 }}>
            AES-256-GCM Local Vault
          </span>
          <h1>Saved Logins</h1>
        </div>
        <span className="status-pill">
          <span className="status-dot" /> Encrypted on device
        </span>
      </div>
      <div className="grid two">
        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <KeyRound size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Portal & School Gmail Logins</h3>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
            Encrypted with your master password on this machine. Never sent anywhere in plaintext.
          </p>
          <label className="field">
            <span>Provider / Service</span>
            <select
              value={form.lms}
              onChange={(e) => {
                const opt = LMS_OPTIONS.find((l) => l.id === e.target.value)!;
                setForm({ ...form, lms: opt.id, portalUrl: opt.url, label: opt.name });
              }}
            >
              {LMS_OPTIONS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Label</span>
            <input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </label>
          <label className="field">
            <span>Portal URL</span>
            <input value={form.portalUrl} onChange={(e) => setForm({ ...form, portalUrl: e.target.value })} />
          </label>
          <label className="field">
            <span>School Gmail / Username</span>
            <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </label>
          <label className="field">
            <span>School Password / App Password</span>
            <input
              type="password"
              placeholder="Your school account password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </label>
          <p className="error">{error}</p>
          <button className="btn" style={{ width: "100%" }} onClick={save}>
            Save Login
          </button>
        </div>

        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <ShieldCheck size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Saved Credentials</h3>
            </div>
            <span className="pill">{credentials.length} saved</span>
          </div>
          {credentials.length === 0 && (
            <div className="empty-state" style={{ padding: "36px 18px" }}>
              <div className="empty-state-icon">
                <KeyRound size={20} />
              </div>
              <b style={{ display: "block", fontSize: 14, marginBottom: 4 }}>No logins saved yet</b>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Store your Toddle, Classroom, or School Gmail credentials on the left for one-click portal launch.
              </p>
            </div>
          )}
          {credentials.map((c) => (
            <div className="task-row" key={c.id}>
              <div>
                <b>{c.label}</b>
                <div className="muted" style={{ fontSize: 12 }}>
                  {c.email} · {revealedIds[c.id] ? <span style={{ color: "var(--accent)" }}>{c.password}</span> : "••••••••"}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button className="icon-btn" title={revealedIds[c.id] ? "Hide password" : "Show password"} onClick={() => toggleReveal(c.id)}>
                  {revealedIds[c.id] ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button className="btn tiny ghost" title="Open portal in Study Browser" onClick={() => onLaunchUrl(c.portalUrl)}>
                  Launch
                </button>
                <button
                  className="btn tiny danger ghost"
                  title="Destroy record"
                  onClick={async () => {
                    const next = credentials.filter((x) => x.id !== c.id);
                    await api().invoke("vault:save", next);
                    setCredentials(next);
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Settings({
  user,
  workspace,
  theme,
  openAtLogin,
  autoCrawlEnabled,
  autoCrawlUrl,
  autoCrawlLastRun,
  autoCrawlStatus,
  autoCrawling,
  onAutoCrawlToggle,
  onAutoCrawlUrlSave,
  onRunAutoCrawlNow,
  onUserUpdate,
  onTheme,
  onPersist,
  onAuto,
  onResetWorkspace,
  onLogout
}: {
  user: User;
  workspace: Workspace;
  theme: ThemeId;
  openAtLogin: boolean;
  autoCrawlEnabled: boolean;
  autoCrawlUrl: string;
  autoCrawlLastRun: number | null;
  autoCrawlStatus: string;
  autoCrawling: boolean;
  onAutoCrawlToggle: (enabled: boolean, targetUrl: string) => void;
  onAutoCrawlUrlSave: (targetUrl: string) => void;
  onRunAutoCrawlNow: (targetUrl: string) => void;
  onUserUpdate: (u: User) => void;
  onTheme: (id: ThemeId) => void;
  onPersist: (w: Workspace) => void;
  onAuto: (value: boolean) => void;
  onResetWorkspace: () => void;
  onLogout: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [school, setSchool] = useState(user.school);
  const [schoolGmail, setSchoolGmail] = useState(user.schoolGmail || user.email);
  const [profileMsg, setProfileMsg] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [crawlTargetInput, setCrawlTargetInput] = useState(autoCrawlUrl);

  useEffect(() => {
    setCrawlTargetInput(autoCrawlUrl);
  }, [autoCrawlUrl]);

  const crawlPermissions = workspace.crawlPermissions || [
    "classroom.google.com",
    "web.toddleapp.com",
    "canvas.instructure.com",
    "managebac.com",
    "mail.google.com",
    "google.com"
  ];

  async function saveProfile() {
    try {
      const updated = await api().invoke("auth:update-profile", {
        name,
        school,
        schoolGmail
      });
      onUserUpdate(updated);
      setProfileMsg("Profile updated successfully.");
      setTimeout(() => setProfileMsg(""), 3000);
    } catch (e) {
      setProfileMsg(e instanceof Error ? e.message : "Update failed.");
    }
  }

  function addCrawlDomain() {
    const clean = newDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!clean || crawlPermissions.includes(clean)) return;
    onPersist({
      ...workspace,
      crawlPermissions: [...crawlPermissions, clean]
    });
    setNewDomain("");
  }

  function removeCrawlDomain(domain: string) {
    onPersist({
      ...workspace,
      crawlPermissions: crawlPermissions.filter((d) => d !== domain)
    });
  }

  function exportBackup() {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(workspace, null, 2));
    const dlAnchor = document.createElement("a");
    dlAnchor.setAttribute("href", dataStr);
    dlAnchor.setAttribute("download", `meredian_backup_${new Date().toISOString().slice(0, 10)}.json`);
    dlAnchor.click();
  }

  return (
    <>
      <div className="topbar">
        <div>
          <p className="kicker">{user.schoolGmail || user.email}</p>
          <h1>Settings</h1>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn ghost" onClick={() => api().invoke("app:restart").catch(() => undefined)}>
            <RotateCw size={16} /> Restart App
          </button>
          <button className="btn ghost" onClick={onLogout}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </div>

      <div className="grid two" style={{ marginBottom: 20 }}>
        <div className="panel card">
          <div className="card-head">
            <div className="card-title-wrap">
              <div className="card-icon">
                <Mail size={16} />
              </div>
              <h3 style={{ margin: 0 }}>School Profile</h3>
            </div>
          </div>
          <label className="field">
            <span>Full Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>School / Institution</span>
            <input value={school} onChange={(e) => setSchool(e.target.value)} />
          </label>
          <label className="field">
            <span>School Gmail</span>
            <input value={schoolGmail} onChange={(e) => setSchoolGmail(e.target.value)} />
          </label>
          {profileMsg && <p className="muted" style={{ fontSize: 13, color: "var(--accent)" }}>{profileMsg}</p>}
          <button className="btn tiny" onClick={saveProfile}>
            Update Profile
          </button>
        </div>

        <div className="panel card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div>
            <div className="card-head">
              <div className="card-title-wrap">
                <div className="card-icon">
                  <Sparkles size={16} />
                </div>
                <h3 style={{ margin: 0 }}>Windows Desktop Integration</h3>
              </div>
            </div>
            <label className={`toggle-row ${openAtLogin ? "on" : ""}`}>
              <div>
                <b style={{ fontSize: 13, display: "block" }}>Launch at Windows sign-in</b>
                <span className="muted" style={{ fontSize: 12 }}>
                  Open Meredian automatically when this laptop starts
                </span>
              </div>
              <div className="toggle-switch" />
              <input type="checkbox" checked={openAtLogin} onChange={(e) => onAuto(e.target.checked)} />
            </label>
            <p className="muted" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.55 }}>
              Open anytime with <b>Win + Alt + M</b> or <b>Ctrl + Alt + M</b>. Closing the window minimizes Meredian to the
              system tray so shortcuts and difficulty-based reminders remain active.
            </p>
          </div>

          <div style={{ marginTop: 18, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
            <b style={{ fontSize: 13 }}>Data Management</b>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn tiny ghost" onClick={exportBackup}>
                Export Backup (JSON)
              </button>
              <button
                className="btn tiny danger ghost"
                onClick={() => {
                  if (window.confirm("Are you sure you want to reset tasks and curriculum?")) {
                    onResetWorkspace();
                  }
                }}
              >
                Reset Workspace
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Automated 30-Minute LMS & Web Crawler */}
      <div className="panel card" style={{ marginBottom: 20 }}>
        <div className="card-head" style={{ marginBottom: 8 }}>
          <div className="card-title-wrap">
            <div className="card-icon">
              <Globe size={16} />
            </div>
            <h3 style={{ margin: 0 }}>Automatic 30-Minute LMS & Web Crawler</h3>
          </div>
          <span className="pill">{autoCrawlEnabled ? "Every 30 min" : "Off"}</span>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "4px 0 12px" }}>
          Automatically scan your chosen LMS or web application every 30 minutes in a sandboxed background view and import new assignments without duplicating existing tasks.
        </p>

        <label className={`toggle-row ${autoCrawlEnabled ? "on" : ""}`} style={{ marginBottom: 14 }}>
          <div>
            <b style={{ fontSize: 13, display: "block" }}>Enable automatic 30-minute crawl</b>
            <span className="muted" style={{ fontSize: 12 }}>
              Runs quietly while Meredian is unlocked (even when minimized to the system tray)
            </span>
          </div>
          <div className="toggle-switch" />
          <input
            type="checkbox"
            checked={autoCrawlEnabled}
            onChange={(e) => onAutoCrawlToggle(e.target.checked, crawlTargetInput)}
          />
        </label>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          {LMS_OPTIONS.filter((opt) => opt.id !== "custom").map((opt) => {
            const active = crawlTargetInput.trim().toLowerCase().startsWith(opt.url.toLowerCase());
            return (
              <button
                key={opt.id}
                type="button"
                className={`btn tiny ${active ? "" : "ghost"}`}
                onClick={() => {
                  setCrawlTargetInput(opt.url);
                  onAutoCrawlUrlSave(opt.url);
                }}
              >
                {opt.name}
              </button>
            );
          })}
        </div>

        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <input
            className="box-input"
            placeholder="https://classroom.google.com or custom web app URL"
            value={crawlTargetInput}
            onChange={(e) => setCrawlTargetInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && onAutoCrawlUrlSave(crawlTargetInput)}
            style={{ flex: 1 }}
          />
          <button className="btn tiny ghost" type="button" onClick={() => onAutoCrawlUrlSave(crawlTargetInput)}>
            Save URL
          </button>
          <button
            className="btn tiny"
            type="button"
            disabled={autoCrawling || !crawlTargetInput.trim()}
            onClick={() => onRunAutoCrawlNow(crawlTargetInput)}
          >
            <RotateCw size={13} /> {autoCrawling ? "Crawling..." : "Crawl Now"}
          </button>
        </div>

        <div className="muted" style={{ fontSize: 12, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <span>{autoCrawlStatus || "Not run yet. Sign in to your LMS inside Study Browser first."}</span>
          {autoCrawlLastRun && (
            <span>Last run: {new Date(autoCrawlLastRun).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
          )}
        </div>
      </div>

      {/* UI Choices & Layout Preferences */}
      <div className="grid two" style={{ marginBottom: 20 }}>
        <div className="panel card">
          <div className="card-head" style={{ marginBottom: 8 }}>
            <div className="card-title-wrap">
              <div className="card-icon">
                <Sliders size={16} />
              </div>
              <h3 style={{ margin: 0 }}>UI Layout & Density</h3>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 13, margin: "4px 0 14px" }}>
            Adjust the density and scale of task rows, calendar cells, and navigation.
          </p>
          <div className="density-grid">
            {[
              { id: "compact", title: "Compact", desc: "Tighter rows, denser view" },
              { id: "spacious", title: "Spacious", desc: "Balanced padding & gaps" },
              { id: "extra-spacious", title: "Extra Spacious", desc: "Loose, airy layout" }
            ].map((d) => {
              const active = (workspace.uiDensity || "spacious") === d.id;
              return (
                <button
                  key={d.id}
                  className={`theme-card ${active ? "on" : ""}`}
                  style={{ padding: 12, gap: 6, cursor: "pointer" }}
                  onClick={() => onPersist({ ...workspace, uiDensity: d.id as Workspace["uiDensity"] })}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
                    <b style={{ fontSize: 13 }}>{d.title}</b>
                    {active && <CheckCircle2 size={14} color="var(--accent)" />}
                  </div>
                  <div className="muted" style={{ fontSize: 11, lineHeight: 1.35 }}>{d.desc}</div>
                </button>
              );
            })}
          </div>

          <div style={{ marginTop: 18 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", display: "block", marginBottom: 8 }}>
              Visual Atmosphere & Ambiance
            </span>
            <div className="tabs">
              {[
                { id: "cosmic", label: "Cosmic Glow" },
                { id: "minimal", label: "Clean Studio" }
              ].map((item) => (
                <button
                  key={item.id}
                  className={(workspace.uiAmbiance || "cosmic") === item.id ? "active" : ""}
                  onClick={() => onPersist({ ...workspace, uiAmbiance: item.id as Workspace["uiAmbiance"] })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="panel card">
          <div className="card-head" style={{ marginBottom: 8 }}>
            <div className="card-title-wrap">
              <div className="card-icon">
                <ShieldCheck size={16} />
              </div>
              <h3 style={{ margin: 0 }}>Permitted Web Crawler Domains</h3>
            </div>
            <span className="pill">{crawlPermissions.length} allowed</span>
          </div>
          <p className="muted" style={{ fontSize: 13, margin: "4px 0 12px" }}>
            Domains authorized for assignment crawling inside Study Browser. Meredian extracts deadlines from any permitted academic portal.
          </p>

          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input
              className="box-input"
              placeholder="e.g. portal.myschool.edu"
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addCrawlDomain()}
              style={{ flex: 1 }}
            />
            <button className="btn tiny" onClick={addCrawlDomain}>
              <Plus size={13} /> Add Domain
            </button>
          </div>

          <div className="domain-list">
            {crawlPermissions.map((domain) => (
              <div key={domain} className="domain-row">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Globe size={14} color="var(--accent)" />
                  <b>{domain}</b>
                </div>
                <button
                  className="btn tiny ghost danger"
                  title="Remove permission"
                  onClick={() => removeCrawlDomain(domain)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="section-heading">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Palette size={16} color="var(--accent)" />
          <h3>Color Schemes ({THEMES.length} Themes)</h3>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          Click any theme to instantly apply across the app
        </span>
      </div>

      <div className="theme-grid">
        {THEMES.map((item) => {
          const [bgColor, panelColor, accentColor] = item.swatches;
          const isActive = theme === item.id;
          return (
            <button
              key={item.id}
              className={`theme-card panel ${isActive ? "on" : ""}`}
              onClick={() => onTheme(item.id)}
            >
              <div className="theme-preview" style={{ background: bgColor }}>
                <div className="theme-preview-nav" style={{ background: panelColor }}>
                  <i style={{ background: accentColor, opacity: 1 }} />
                  <i style={{ background: accentColor }} />
                  <i style={{ background: accentColor }} />
                </div>
                <div className="theme-preview-main">
                  <div className="theme-preview-bar" style={{ background: accentColor }} />
                  <div className="theme-preview-cards">
                    <span style={{ background: panelColor }} />
                    <span style={{ background: panelColor }} />
                  </div>
                </div>
              </div>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <b>{item.name}</b>
                  <span className="pill" style={{ fontSize: 10, textTransform: "uppercase", padding: "2px 7px" }}>
                    {isActive ? "Active" : item.type}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4, lineHeight: 1.4 }}>{item.line}</div>
              </div>
              <div className="swatches">
                {item.swatches.map((color, idx) => (
                  <i key={idx} className="swatch" style={{ background: color }} />
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </>
  );
}
