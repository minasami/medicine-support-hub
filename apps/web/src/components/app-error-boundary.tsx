import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = {
  children: ReactNode;
};

type State = {
  error: Error | null;
};

/**
 * Visible boot-time error UI. Without this, uncaught render errors produce a
 * blank Capacitor WebView (white screen) with no recovery path.
 *
 * The words are for the person holding the phone, not for whoever is testing the build. Two
 * languages, both short, and the one thing a frightened reader needs to know: the numbers on an
 * emergency page are in the document itself, so they are still there and still dial. No mention of
 * app stores, testing channels or caches - none of that is something a reader can act on while
 * something is happening.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("AppErrorBoundary", error, info.componentStack);
  }

  private reload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;

    const message = this.state.error.message || "Unknown error";
    return (
      <div
        role="alert"
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 24,
          fontFamily: "system-ui, sans-serif",
          background: "#fff7ed",
          color: "#9a3412",
          textAlign: "center",
        }}
      >
        <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }} dir="rtl" lang="ar">
          حصل خطأ
        </h1>
        <p
          dir="rtl"
          lang="ar"
          style={{ margin: 0, maxWidth: 420, lineHeight: 1.7, color: "#7c2d12" }}
        >
          الصفحة وقفت قبل ما تفتح. اضغط «إعادة التحميل» وجرب تاني. لو الصفحة دي صفحة طوارئ،
          الأرقام اللي فوق لسه شغالة وممكن تتصل بيها.
        </p>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }} dir="ltr" lang="en">
          Something went wrong
        </h2>
        <p
          dir="ltr"
          lang="en"
          style={{ margin: 0, maxWidth: 420, lineHeight: 1.6, color: "#7c2d12" }}
        >
          The page hit an error while opening. Tap Reload. If this is an emergency page, the numbers
          above still work and you can call them.
        </p>
        <button
          type="button"
          onClick={this.reload}
          style={{
            marginTop: 8,
            padding: "12px 20px",
            borderRadius: 10,
            border: "none",
            background: "#ea580c",
            color: "#fff",
            fontWeight: 600,
            fontSize: 15,
            cursor: "pointer",
          }}
        >
          <span dir="rtl" lang="ar">
            إعادة التحميل
          </span>
          <span aria-hidden="true"> · </span>
          <span dir="ltr" lang="en">
            Reload
          </span>
        </button>
        <details style={{ maxWidth: "100%", color: "#7c2d12", fontSize: 12 }}>
          <summary style={{ cursor: "pointer" }}>
            <span dir="rtl" lang="ar">
              تفاصيل تقنية
            </span>
            <span aria-hidden="true"> · </span>
            <span dir="ltr" lang="en">
              Technical details
            </span>
          </summary>
          <pre
            style={{
              margin: "8px 0 0",
              maxWidth: "100%",
              overflow: "auto",
              padding: 12,
              borderRadius: 8,
              background: "#ffedd5",
              fontSize: 12,
              textAlign: "left",
            }}
          >
            {message}
          </pre>
        </details>
      </div>
    );
  }
}
