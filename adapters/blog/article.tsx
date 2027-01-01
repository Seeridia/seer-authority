import {
  BookmarkCheck,
  BookOpen,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleUserRound,
  Inbox,
  Link2,
  LogOut,
  Menu,
  NotebookPen,
  PenLine,
  Search,
  Send,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Brand } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Cover } from "./cover";
import { type Auth, EmbeddedLogin, Initial, LoginCard, useSeer } from "./login";
import type { Profile } from "./protocol";
import type { Reading, Reply, SiteData } from "./site";

const title = "把春天画进一张封面";
const series = ["从照片里挑出主色", title, "给山坡换上夜色"];
const discussion = location.pathname === "/discussion";
const sample =
  "我试着做了一张竖版封面。把太阳和小鸟留在上半幅，再向下延长草坡，就能当手机壁纸了。\n\n建议在文末加一组横版和竖版的对照图。";
const storageKey = "blog.spring.";
const unsaved = new Map<string, string>();
function storage(key: string, value?: string) {
  if (value === undefined && unsaved.has(key)) return unsaved.get(key) ?? "";
  try {
    if (value === undefined) return sessionStorage.getItem(storageKey + key) ?? "";
    if (value) sessionStorage.setItem(storageKey + key, value);
    else sessionStorage.removeItem(storageKey + key);
    unsaved.delete(key);
  } catch {
    if (value !== undefined) unsaved.set(key, value);
  }
  return "";
}

function useDraft(id: string) {
  const [text, setText] = useState(() => storage(id));
  const edit = useCallback(
    (next: string) => {
      setText(next);
      storage(id, next);
    },
    [id],
  );
  return [text, edit] as const;
}

function Modal({
  heading,
  close,
  children,
}: {
  heading: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="blog-modal" showCloseButton={false}>
        <div className="between">
          <DialogTitle>{heading}</DialogTitle>
          <DialogClose aria-label="关闭">
            <X />
          </DialogClose>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function Header({ auth }: { auth: Auth }) {
  const [panel, setPanel] = useState<"menu" | "search" | "account" | null>(null);
  const [query, setQuery] = useState("");
  const profile = auth.profile;
  const links = (
    <>
      <a href="/" aria-current={!discussion ? "page" : undefined}>
        文章
      </a>
      <a href="/#series">归档</a>
      <a href="/discussion" aria-current={discussion ? "page" : undefined}>
        讨论区
      </a>
    </>
  );
  return (
    <>
      <header>
        <nav>
          <a className="blog-logo" href="/">
            <span>
              <NotebookPen />
            </span>
            Blog
          </a>
          {links}
          <button
            type="button"
            aria-label="搜索文章"
            className="search"
            onClick={() => setPanel("search")}
          >
            <Search />
          </button>
          <span className="nav-divider" />
          <button
            type="button"
            className="nav-user"
            aria-label="账户菜单"
            onClick={() => setPanel("account")}
          >
            {profile ? (
              <>
                <Initial name={profile.name} />
                {profile.name}
              </>
            ) : (
              <>
                访客
                <CircleUserRound />
              </>
            )}
          </button>
          <button
            type="button"
            className="mobile-menu"
            aria-label="打开菜单"
            onClick={() => setPanel("menu")}
          >
            <Menu />
          </button>
        </nav>
      </header>
      {panel && (
        <Modal
          heading={{ account: "本站账户", menu: "Blog", search: "搜索文章" }[panel]}
          close={() => setPanel(null)}
        >
          {panel === "search" ? (
            <>
              <input
                type="search"
                placeholder="搜索标题"
                aria-label="搜索标题"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {title.includes(query.trim()) ? (
                <a href="/" onClick={() => setPanel(null)}>
                  {title}
                </a>
              ) : (
                <p>没有匹配的文章。</p>
              )}
            </>
          ) : (
            <>
              {panel === "menu" && links}
              {profile ? (
                <>
                  <strong>{profile.name}</strong>
                  <Button
                    className="blog-action"
                    onClick={() => {
                      setPanel(null);
                      void auth.launch("switch");
                    }}
                  >
                    切换账户
                  </Button>
                  <Button
                    className="blog-action"
                    variant="outline"
                    onClick={() => {
                      setPanel(null);
                      void auth.logout();
                    }}
                  >
                    退出此网站
                  </Button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPanel(null);
                    void auth.launch("seer");
                  }}
                >
                  使用 SEER 登录
                </button>
              )}
              <a href="/button">单按钮登录</a>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

function Heading() {
  return (
    <>
      <div className="crumb">
        <a href="/#series">设计随笔</a>
        <ChevronRight />
        插画
      </div>
      <h1>{title}</h1>
    </>
  );
}

function Story({ count }: { count: number }) {
  const [copied, setCopied] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${location.origin}/`);
      setCopied("已复制文章链接。");
    } catch {
      setCopied("请从地址栏复制文章链接。");
    }
  }
  return (
    <article>
      <Heading />
      <div className="byline">
        <Initial name="顾岚" />
        <strong>顾岚</strong>
        <span />4 月 12 日　·　约 3 分钟阅读
      </div>
      <hr />
      <p>
        周末去郊外散步，我拍下了两只飞过山头的鸟。回家翻看照片时，最想留下的却是那片空荡荡的蓝天。我试着用几个简单的形状，把这一天画成了博客的春日封面。
      </p>
      <Cover />
      <h2>给天空多留一点位置</h2>
      <p>
        先用几道弧线叠出远山和草坡，把太阳放在右边。左边看起来有点空，我加了两只小鸟，一大一小。画完才发现，留给它们飞过去的那段空白，正好是我喜欢这张照片的原因。
      </p>
      <div className="tools">
        <a href="/discussion">
          <Inbox />
          查看讨论 · {count}
        </a>
        <button type="button" onClick={copy}>
          <Link2 />
          复制文章链接
        </button>
        <span role="status">{copied}</span>
      </div>
    </article>
  );
}

function Archive() {
  const [preview, setPreview] = useState<number>();
  return (
    <section id="series" className="series">
      <h3>插画系列</h3>
      {series.map((name, i) => (
        <button
          key={name}
          type="button"
          aria-current={i === 1 ? "page" : undefined}
          onClick={() => {
            if (i === 1) window.scrollTo(0, 0);
            else setPreview(i);
          }}
        >
          <code>0{i + 1}</code>
          {name}
        </button>
      ))}
      {preview !== undefined && (
        <Modal heading={series[preview] ?? ""} close={() => setPreview(undefined)}>
          <p>
            {preview === 0
              ? "试着从一张照片里选出三种颜色，分别给天空、山和前景。"
              : "把白天的草坡留在原处，看看换成深蓝的夜空后，月亮应该放在哪里。"}
          </p>
          <a href="/">继续阅读《{title}》</a>
        </Modal>
      )}
    </section>
  );
}

type Write = (data: object) => Promise<boolean>;
type EditorProps = { user: Profile; reading: Reading; write: Write; busy: boolean; error: string };

function Contributions({ user, reading, write, busy, error }: EditorProps) {
  const id = `note.${user.key}`;
  const [text, edit] = useDraft(id);
  const [open, setOpen] = useState(() => storage(`${id}.open`) === "yes");
  function show(value: boolean) {
    storage(`${id}.open`, value ? "yes" : "");
    setOpen(value);
  }
  return (
    <>
      <Button
        className="blog-action"
        aria-pressed={reading.saved}
        disabled={busy}
        onClick={() => write({ action: "bookmark", saved: !reading.saved })}
      >
        {reading.saved ? (
          <>
            <BookmarkCheck />
            已收藏，取消收藏
          </>
        ) : (
          <>
            <BookOpen />
            收藏这篇文章
          </>
        )}
      </Button>
      <Button className="blog-action" disabled={busy} variant="outline" onClick={() => show(true)}>
        <PenLine />
        {reading.note ? "查看投稿进度" : text ? "继续投稿" : "向作者投稿"}
      </Button>
      {open && (
        <Modal heading={reading.note ? "投稿已提交" : "向作者投稿"} close={() => show(false)}>
          {reading.note ? (
            <>
              <div className="feedback">
                <CircleCheck />
                <div>
                  <strong>等待作者审阅</strong>
                  <p>演示稿已记录，没有向作者发送消息。</p>
                </div>
              </div>
              <strong>{title}</strong>
              <p className="note-body">{reading.note}</p>
              <Button className="blog-action" onClick={() => show(false)}>
                返回文章
              </Button>
            </>
          ) : (
            <>
              <div className="between">
                <strong>{title}</strong>
                <button type="button" disabled={busy} onClick={() => edit(text ? "" : sample)}>
                  {text ? (
                    "清空"
                  ) : (
                    <>
                      <PenLine />
                      填入示例
                    </>
                  )}
                </button>
              </div>
              <Textarea
                aria-label="投稿内容"
                maxLength={2000}
                value={text}
                onChange={(e) => edit(e.target.value)}
                placeholder="写下想补充的内容或配图建议…"
                disabled={busy}
              />
              <div className="signature">
                <Initial name={user.name} />以{user.name}身份编辑
              </div>
              {!!error && <p role="alert">{error}</p>}
              <div className="note-actions">
                <Button className="blog-action" variant="outline" onClick={() => show(false)}>
                  返回文章
                </Button>
                <Button
                  className="blog-action"
                  disabled={busy || !text.trim()}
                  onClick={async () => {
                    if (await write({ action: "note", text })) edit("");
                  }}
                >
                  提交给作者
                </Button>
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

function Exit({ auth }: { auth: Auth }) {
  return (
    <button type="button" className="signout" onClick={auth.logout}>
      <LogOut />
      退出此网站
    </button>
  );
}
function Sidebar({
  auth,
  reading,
  write,
  busy,
  error,
}: {
  auth: Auth;
  reading: Reading;
  write: Write;
  busy: boolean;
  error: string;
}) {
  const [info, setInfo] = useState(false);
  const user = auth.phase === "idle" && auth.profile;
  return (
    <aside id="signin">
      {user ? (
        <div className="members">
          <div className="profile">
            <Initial name={user.name} />
            <div>
              <h3>{user.name}</h3>
              <p>通过 SEER 登录</p>
            </div>
            <Badge>已登录</Badge>
          </div>
          <h2>收藏与投稿</h2>
          <p>你可以收藏这篇文章，也可以把想法发给作者。</p>
          <Contributions
            key={user.key}
            user={user}
            reading={reading}
            write={write}
            busy={busy}
            error={error}
          />
          <div className="between">
            <Exit auth={auth} />
            <button type="button" onClick={() => auth.launch("switch")}>
              切换账户
            </button>
          </div>
        </div>
      ) : (
        <div className="guest">
          <div>
            <h2>收藏与投稿</h2>
            <p>登录 Blog 后，收藏这篇文章或向作者投稿。</p>
          </div>
          <LoginCard auth={auth} />
          <button
            type="button"
            className="info"
            aria-expanded={info}
            onClick={() => setInfo(!info)}
          >
            <CircleHelp />
            了解本网站如何使用账户信息
          </button>
          {info && (
            <p>
              Blog 用 SEER
              账户标识区分收藏和投稿，回复时只显示署名。不需要提供邮箱。你可以在个人中心撤回授权。
            </p>
          )}
        </div>
      )}
      {!!error && <p role="alert">{error}</p>}
      <hr />
      <Archive />
    </aside>
  );
}

function ReplyBox({
  auth,
  user,
  write,
  busy,
}: {
  auth: Auth;
  user: Profile;
  write: Write;
  busy: boolean;
}) {
  const [text, edit] = useDraft(`reply.${user.key}`);
  const [sent, setSent] = useState(false);
  return (
    <>
      <div className="between reply-author">
        <button
          type="button"
          aria-label={`切换账户，当前为${user.name}`}
          title="切换账户"
          onClick={() => auth.launch("switch")}
        >
          <Initial name={user.name} />
          {user.name}
        </button>
        <Exit auth={auth} />
      </div>
      {sent ? (
        <>
          <div className="feedback" role="status">
            <CircleCheck />
            回复已显示在这条讨论下。
          </div>
          <button type="button" onClick={() => setSent(false)}>
            继续回复
          </button>
        </>
      ) : (
        <>
          <div className="between">
            <strong>回复夏楠</strong>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                edit(text ? "" : "我会先框住太阳和小鸟，再向下延长草坡。两边的云裁掉一点也很好看。")
              }
            >
              {text ? "清空" : "填入示例"}
            </button>
          </div>
          <div className="reply-box">
            <Textarea
              value={text}
              aria-label="回复夏楠"
              disabled={busy}
              placeholder="写下你的回复…"
              maxLength={1000}
              onChange={(e) => edit(e.target.value)}
            />
            <Button
              className="blog-action"
              disabled={busy || !text.trim()}
              onClick={async () => {
                if (await write({ action: "reply", text })) {
                  edit("");
                  setSent(true);
                }
              }}
            >
              <Send />
              发送回复
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function Comment({
  name,
  text,
  initial = false,
}: {
  name: string;
  text: string;
  initial?: boolean;
}) {
  return (
    <div className={initial ? "comment original" : "comment"}>
      <Initial name={name} />
      <div>
        <p>
          {name} · {initial ? "3 小时前" : "刚刚"}
        </p>
        <p>{text}</p>
      </div>
    </div>
  );
}
function Discussion({
  auth,
  replies,
  write,
  busy,
  error,
}: {
  auth: Auth;
  replies: Reply[];
  write: Write;
  busy: boolean;
  error: string;
}) {
  return (
    <main className="discussion">
      <Heading />
      <hr />
      <h3>
        讨论 <code>{12 + replies.length}</code>
      </h3>
      <Comment
        name="夏楠"
        text="想把这张图做成手机壁纸。裁成竖版时，怎么才能同时留下太阳和两只小鸟？"
        initial
      />
      {replies.map((reply) => (
        <Comment key={reply.id} name={reply.author} text={reply.text} />
      ))}
      {auth.profile && auth.phase === "idle" && auth.confirmed ? (
        <ReplyBox
          key={auth.profile.key}
          user={auth.profile}
          auth={auth}
          write={write}
          busy={busy}
        />
      ) : (
        <>
          <strong id="signin">登录后参与这条讨论</strong>
          <LoginCard auth={auth} variant="continue" />
          <p className="hint">你可以切换账户，也可以继续以访客身份阅读。</p>
        </>
      )}
      {!!error && <p role="alert">{error}</p>}
    </main>
  );
}

function InlineArticle({
  auth,
  replies,
  write,
  busy,
  error,
}: {
  auth: Auth;
  replies: Reply[];
  write: Write;
  busy: boolean;
  error: string;
}) {
  const user = auth.profile;
  const id = user ? `comment.${user.key}` : "public-comment";
  const [text, edit] = useDraft(id);
  const [posted, setPosted] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const resume = useRef(!!user && !!unsaved.get(id));
  const switching = !!user && ["starting", "waiting", "checking"].includes(auth.phase);
  const locked = busy || switching || auth.phase === "loading";
  useLayoutEffect(() => {
    if (id === "public-comment" || storage(id)) return;
    const guest = storage("public-comment");
    if (!guest) return;
    edit(guest);
    storage("public-comment", "");
  }, [id, edit]);
  useLayoutEffect(() => {
    if (!resume.current || busy) return;
    resume.current = false;
    editor.current?.focus({ preventScroll: true });
  }, [busy]);
  const login = () => auth.launch("seer");
  const sign = (
    <Button className="blog-action sign" onClick={login} disabled={auth.phase === "loading"}>
      <Brand size="mark" />
      使用 SEER 登录
    </Button>
  );
  return (
    <div className="blog-inline">
      <header>
        <nav>
          <a className="blog-logo" href="/">
            <BookOpen />
            Blog
          </a>
          <a href="/">文章</a>
          <a href="#discussion">讨论</a>
          {user ? (
            <button type="button" aria-label="切换账户" onClick={() => auth.launch("switch")}>
              {switching ? <CircleUserRound /> : <Initial name={user.name} />}
            </button>
          ) : (
            sign
          )}
        </nav>
      </header>
      <main>
        <article>
          <small>设计笔记　/　8 月 12 日</small>
          <h1>一组花瓣的八种变化</h1>
          <div className="petals" role="img" aria-label="由蓝色几何花瓣层层叠出的图案" />
          <p>
            从一个简单的几何形状开始，改变它的旋转角度、重复次数和色彩，就能得到完全不同的图案。
          </p>
          <p>
            第一步是确定旋转中心。我把花瓣的一端放在画布中央，每次转动相同的角度，再观察花瓣之间的留白。
          </p>
        </article>
        <section id="discussion" aria-label="讨论" tabIndex={-1}>
          <h3>讨论 · {replies.length}</h3>
          {replies.map((reply) => (
            <Comment key={reply.id} name={reply.author} text={reply.text} />
          ))}
          <hr />
          {posted ? (
            <div className="feedback" role="status">
              <CircleCheck />
              <div>
                <strong>评论已发表</strong>
                <p>{posted}</p>
                <button type="button" onClick={() => setPosted("")}>
                  回到文章
                </button>
              </div>
            </div>
          ) : (
            <>
              <label htmlFor="draft">你的评论</label>
              <Textarea
                ref={editor}
                id="draft"
                maxLength={1000}
                placeholder="写下评论…"
                value={switching ? "" : text}
                disabled={locked}
                onChange={(event) => edit(event.target.value)}
              />
              {user && !switching ? (
                <>
                  <div className="profile">
                    <Initial name={user.name} />
                    <div>
                      <strong>{user.name}</strong>
                      <p>{user.username ? `@${user.username}` : "SEER 账户"}</p>
                    </div>
                    <Badge role="status">
                      {auth.phase === "cancelled" ? "仍在使用此账户" : "已登录"}
                    </Badge>
                  </div>
                  <Button
                    className="blog-action"
                    disabled={!text.trim() || locked}
                    onClick={async () => {
                      if (await write({ action: "reply", text })) {
                        edit("");
                        setPosted(text);
                      }
                    }}
                  >
                    发表评论
                  </Button>
                </>
              ) : (
                <>
                  <p className="sign-hint" role="status">
                    {auth.phase === "cancelled"
                      ? "本次登录未完成，你可以继续浏览。"
                      : "登录后即可发表评论。"}
                  </p>
                  {sign}
                  <button type="button" onClick={login} disabled={auth.phase === "loading"}>
                    其他登录方式
                  </button>
                </>
              )}
            </>
          )}
          {user && !switching && <Exit auth={auth} />}
          {!!error && <p role="alert">{error}</p>}
          <EmbeddedLogin auth={auth} />
        </section>
      </main>
    </div>
  );
}

function Blog() {
  const auth = useSeer(
    discussion ? "discussion" : "article",
    () => !Array.from(unsaved.values()).some(Boolean),
  );
  const owner = useRef<{ id: string; paused: boolean } | null>(null);
  const [replies, setReplies] = useState<Reply[]>([]);
  const key = auth.profile?.key;
  useLayoutEffect(() => {
    if (!auth.embedded) return;
    const previous = owner.current;
    if (key) {
      const id = `comment.${key}`;
      if (previous && previous.id !== id) storage(previous.id, "");
      owner.current = { id, paused: false };
    } else if (previous && !previous.paused) {
      // A successful logout goes straight to idle. Keep an interrupted draft
      // only in this page's memory until the server identifies the reader.
      const draft = auth.phase === "idle" ? "" : storage(previous.id);
      storage(previous.id, "");
      if (draft) unsaved.set(previous.id, draft);
      owner.current = draft ? { id: previous.id, paused: true } : null;
    }
  }, [auth.embedded, auth.phase, key]);
  return <Reader key={key ?? "guest"} auth={auth} replies={replies} setReplies={setReplies} />;
}

function Reader({
  auth,
  replies,
  setReplies,
}: {
  auth: Auth;
  replies: Reply[];
  setReplies: (replies: Reply[]) => void;
}) {
  const [reading, setReading] = useState<Reading>({ saved: false, note: null });
  const [busy, setBusy] = useState(!!auth.profile);
  const [error, setError] = useState("");
  const key = auth.profile?.key;
  const refresh = auth.refresh;
  useEffect(() => {
    let active = true;
    setError("");
    const init = {
      mode: "same-origin",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    } as const;
    const request = key
      ? fetch("/blog/article", {
          ...init,
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ key, action: "read" }),
        })
      : fetch("/blog/thread", init);
    request
      .then(async (response) => {
        if (!active) return;
        if (response.status === 401) return refresh("unauthorized");
        if (!response.ok) throw new Error();
        const state: SiteData = await response.json();
        if (!active) return;
        setReplies(state.replies);
        if (key) setReading({ note: state.note, saved: state.saved });
      })
      .catch(() => {
        if (active) setError("未能加载文章互动，请刷新后重试。");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [key, refresh, setReplies]);
  async function write(input: object) {
    if (!key || busy) return false;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/blog/article", {
        mode: "same-origin",
        redirect: "error",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...input, key }),
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 401) {
        await refresh("unauthorized");
        return false;
      }
      if (!response.ok) throw new Error();
      const state: SiteData = await response.json();
      setReplies(state.replies);
      setReading({ note: state.note, saved: state.saved });
      return true;
    } catch {
      setError("暂时无法确认操作结果。如有草稿，请先复制。刷新页面后请核对结果，避免重复提交。");
      return false;
    } finally {
      setBusy(false);
    }
  }
  if (auth.embedded)
    return <InlineArticle auth={auth} replies={replies} write={write} busy={busy} error={error} />;
  return (
    <>
      <Header auth={auth} />
      {discussion ? (
        <Discussion auth={auth} replies={replies} write={write} busy={busy} error={error} />
      ) : (
        <main className="columns">
          <Story count={12 + replies.length} />
          <div className="column-rule" />
          <Sidebar auth={auth} write={write} reading={reading} busy={busy} error={error} />
        </main>
      )}
    </>
  );
}

const app = document.getElementById("app");
if (app) createRoot(app).render(<Blog />);
