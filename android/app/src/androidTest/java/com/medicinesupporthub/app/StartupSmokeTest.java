package com.medicinesupporthub.app;

import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class StartupSmokeTest {
    /** The packaged bundle's own origin: Capacitor's local server, not a public URL. */
    private static final String APP_ORIGIN = "https://app.medicinesupport.local";

    @Test
    public void packagedInterfaceStartsAndSurvivesRecreation() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            awaitInterface(scenario);
            scenario.recreate();
            awaitInterface(scenario);
        }
    }

    /**
     * The app reloads itself at a nested path, and that reload is a full document load: /auth/callback
     * after the Google sign-in returns through the app scheme, and /medicines/123 when Android restores
     * the WebView on a detail route. Each load must still fetch the bundle's entry script from the app
     * origin root. With a relative asset base it asked for /auth/assets/index-*.js, the local server
     * answered with index.html, the module never ran, React never mounted, and the boot screen stayed
     * until its 60s "Something went wrong loading the app" fallback.
     */
    @Test
    public void nestedRouteLoadsEntryScriptFromOriginRoot() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            awaitInterface(scenario);

            // A stable nested route: the document stays put, so the entry script's resolved URL is readable.
            assertEntryScriptFromRoot(scenario, "/medicines/123");
            assertMountsAtNestedRoute(scenario, "/medicines/123");

            // The real callback shape. It signs nobody in (the state does not match) and redirects to the
            // sign-in page, so the proof here is that the app mounted at all at a two-segment path.
            assertMountsAtNestedRoute(scenario, "/auth/callback?code=ci-code&state=ci-state");
        }
    }

    private void awaitInterface(ActivityScenario<MainActivity> scenario) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(45);
        AtomicReference<String> state = new AtomicReference<>("WebView did not respond");
        while (System.nanoTime() < deadline) {
            CountDownLatch response = new CountDownLatch(1);
            scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
                "(function(){var b=document.getElementById('msh-boot');" +
                "return !b && document.querySelector('header') && document.getElementById('main-content')" +
                " ? 'ready' : (b ? b.innerText : 'Application interface missing');})()",
                result -> { state.set(result); response.countDown(); }));
            if (response.await(2, TimeUnit.SECONDS) && "\"ready\"".equals(state.get())) return;
            Thread.sleep(250);
        }
        fail("Packaged app did not start: " + state.get());
    }

    /** Loads {@code path} as a document and requires the entry module to resolve under /assets/ on this origin. */
    private void assertEntryScriptFromRoot(ActivityScenario<MainActivity> scenario, String path) throws Exception {
        scenario.onActivity(activity -> activity.getBridge().getWebView().loadUrl(APP_ORIGIN + path));
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(45);
        String last = "no document";
        while (System.nanoTime() < deadline) {
            String state = evaluate(scenario,
                "(function(){var s=document.querySelector('script[type=module][src]');" +
                "if(!s) return 'loading';" +
                "var u=new URL(s.getAttribute('src'),document.baseURI);" +
                "return location.pathname+' '+u.pathname;})()");
            last = state;
            int split = state == null ? -1 : state.indexOf(' ');
            if (split > 0 && path.equals(state.substring(0, split))) {
                String scriptPath = state.substring(split + 1);
                assertTrue(
                    "At " + path + " the entry script resolved to " + scriptPath + ", not " + APP_ORIGIN + "/assets/",
                    scriptPath.startsWith("/assets/"));
                return;
            }
            Thread.sleep(100);
        }
        fail("At " + path + " the entry script never resolved: " + last);
    }

    /** Requires React to have mounted at {@code path}, rather than the boot div and its 60s fallback. */
    private void assertMountsAtNestedRoute(ActivityScenario<MainActivity> scenario, String path) throws Exception {
        scenario.onActivity(activity -> activity.getBridge().getWebView().loadUrl(APP_ORIGIN + path));
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(45);
        String last = "no document";
        while (System.nanoTime() < deadline) {
            String state = evaluate(scenario,
                "(function(){var boot=document.getElementById('msh-boot');" +
                "var root=document.getElementById('root');" +
                "var mounted=!!root&&root.childElementCount>0&&!boot;" +
                "var failed=document.body.innerText.indexOf('Something went wrong loading the app')>=0;" +
                "return (mounted?'mounted':'pending')+(failed?' failed':'')+'@'+location.pathname;})()");
            last = state;
            if (state != null && state.startsWith("mounted") && !state.contains(" failed")) return;
            Thread.sleep(250);
        }
        fail("At " + path + " the packaged app never mounted: " + last);
    }

    private String evaluate(ActivityScenario<MainActivity> scenario, String js) throws Exception {
        AtomicReference<String> out = new AtomicReference<>("");
        CountDownLatch done = new CountDownLatch(1);
        scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
            js, result -> { out.set(result); done.countDown(); }));
        if (!done.await(5, TimeUnit.SECONDS)) return "";
        String value = out.get();
        if (value == null) return "";
        if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
            return value.substring(1, value.length() - 1).replace("\\\"", "\"").replace("\\\\", "\\");
        }
        return value;
    }
}
