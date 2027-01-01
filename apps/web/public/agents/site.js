// Mounts the assistant inside the existing page. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup from assistant-section.html.
// TODO: import the class the page script exports, which reviewDetails() below uses.
// Use the URL index.html loads it from; on a site with several modules, the module that
// keeps the page object. Delete the import if reviewDetails() does not need it, as in
// live URL mode.
import { App } from "./app.js";
import {
  deleteByokProfile,
  getSelectedByokProfile,
  loadByokStore,
  loadTabByokSetup,
  resolveByokRouter,
  saveTabByokSetup,
} from "./runtime/byok.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. Before each irreversible action, it shows its own
 * confirmation dialog, written for the visitor.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "I read the MedS Hub catalogue: 85,895 Egyptian medicines with indicative prices. Ask me what something costs, what an active ingredient is, or what a company makes. Every price I give carries the catalogue version and date it came from.";

  /**
   * The confirmation dialog's words for each irreversible action. Name each button after
   * what it does, so that "Cancel" never has two meanings. With no irreversible action,
   * leave this empty.
   */
  static DIALOGS = {};

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = AssistantMount.statusText(needsKey, booted.connect);
      AssistantMount.addProviderControls();
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * The line under "Ask MedS Hub". A sign-in that has just come back says what happened to
   * it, failure included, so a visitor is never left guessing after approving on Otari.
   *
   * :param needsKey: Whether the chat still has no key.
   * :param signIn: What the runtime's sign-in step returned, or undefined.
   * :return: The line to show.
   */
  static statusText(needsKey, signIn) {
    if (signIn && signIn.message) return signIn.message;
    if (needsKey && new URLSearchParams(location.search).get("code")) {
      return "Assistant needs your AI provider key. The Otari sign-in came back to this page "
        + "but could not be finished here. Select Connect with Otari in AI model settings below "
        + "and approve it again.";
    }
    if (needsKey) {
      return "Assistant needs your AI provider key. Add it in AI model settings below, or use "
        + "Advanced settings there to point the assistant at any OpenAI-compatible endpoint.";
    }
    const setup = AssistantMount.formSetup();
    const provider = AssistantMount.providerLabel(setup.router);
    const named = setup.model ? `${provider} (${setup.model})` : provider;
    return `Assistant on ${named} — ${AssistantMount.keyState || "key saved, not tested"}.`;
  }

  /**
   * The provider a visitor is on, from the endpoint the assistant sends requests to.
   *
   * :param router: The provider's base URL.
   * :return: A short name a visitor recognises.
   */
  static providerLabel(router) {
    const known = [
      ["eu.api.otari.ai", "Otari (EU)"],
      ["api.otari.ai", "Otari"],
      ["openrouter.ai", "OpenRouter"],
      ["generativelanguage.googleapis.com", "Google AI Studio"],
      ["api.groq.com", "Groq"],
      ["api.openai.com", "OpenAI"],
      ["api.anthropic.com", "Anthropic"],
    ];
    const url = String(router || "");
    for (const [host, name] of known) {
      if (url.includes(host)) return name;
    }
    try {
      return new URL(url).host || "your provider";
    } catch {
      return "your provider";
    }
  }

  /**
   * The key, endpoint and model the panel would use right now: what the visitor typed,
   * else the setup this tab applied, else the saved profile.
   *
   * :return: An object with key, router and model, any of which may be empty.
   */
  static formSetup() {
    const field = (id) => {
      const node = document.querySelector(id);
      return node ? String(node.value || "").trim() : "";
    };
    const tab = loadTabByokSetup() || {};
    const profile = getSelectedByokProfile() || {};
    return {
      key: field("#ns-key") || tab.key || profile.key || "",
      router: resolveByokRouter(field("#ns-router") || tab.router || profile.router || ""),
      model: field("#ns-model") || tab.model || profile.model || "",
    };
  }

  /**
   * Add the two controls the runtime's panel does not have: a visible way in for any
   * OpenAI-compatible endpoint, and a button that makes one real call so a visitor learns
   * whether their key works instead of finding out mid-conversation.
   */
  static addProviderControls() {
    try {
      AssistantMount.hideIncompatibleProviders();
      AssistantMount.revealProviderRow();
      AssistantMount.addCustomProviderButton();
      AssistantMount.addTestButton();
      AssistantMount.addRemoveKeyButton();
    } catch (error) {
      console.error("Provider controls failed", error);
    }
  }

  /**
   * Take Anthropic out of the provider row. Its API answers at /v1/messages, not the
   * OpenAI-compatible /chat/completions the rest of the panel and Test connection speak,
   * so a visitor holding a correct Anthropic key would meet an error. Offering no button
   * is better than offering one that cannot work; the /v1/messages path can be added later.
   */
  static hideIncompatibleProviders() {
    const row = document.querySelector(".ns-key-providers");
    if (!row) return;
    for (const name of ["Anthropic"]) {
      const link = row.querySelector(`[data-ns-provider="${name}"]`);
      if (link) link.remove();
    }
  }

  /**
   * Keep the provider row available once a provider is connected. The runtime hides it as
   * soon as a key is saved, which leaves a visitor with no way to switch providers without
   * clearing site data. With a key present it reads "Change provider" and names the one in
   * use, so it is clear what a switch would replace.
   */
  static revealProviderRow() {
    const help = document.querySelector(".ns-key-help");
    if (!help) return;
    const setup = AssistantMount.formSetup();
    const active = setup.key ? AssistantMount.providerLabel(setup.router) : "";
    const named = setup.model ? `${active} (${setup.model})` : active;
    help.hidden = false;
    const heading = help.querySelector("strong");
    if (heading) heading.textContent = active ? "Change provider" : "Don't have an API key?";
    const definition = help.querySelector("p");
    if (definition) definition.hidden = Boolean(active);
    const helpLink = help.querySelector("a[href]");
    if (helpLink) helpLink.hidden = Boolean(active);
    let line = help.querySelector("[data-active-provider]");
    if (!line) {
      line = document.createElement("p");
      line.dataset.activeProvider = "1";
      line.className = "ns-hint";
      help.prepend(line);
    }
    line.hidden = !active;
    line.textContent = active
      ? `In use now: ${named}. Choosing a provider below and selecting Save and start replaces the key saved in this browser.`
      : "";
  }

  /**
   * Offer "Custom (OpenAI-compatible)" beside the provider buttons, opening the advanced
   * settings and putting the cursor in the provider URL field.
   */
  static addCustomProviderButton() {
    const row = document.querySelector(".ns-key-providers");
    if (!row || row.querySelector("[data-custom-provider]")) return;
    const link = document.createElement("a");
    link.href = "#";
    link.dataset.customProvider = "1";
    link.innerHTML = 'Custom (OpenAI-compatible) <span aria-hidden="true">↗</span>'
      + "<small>Any OpenAI-compatible endpoint</small>";
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const advanced = document.querySelector(".ns-settings-advanced");
      if (advanced) advanced.open = true;
      const router = document.querySelector("#ns-router");
      if (router) router.focus();
    });
    row.append(link);
  }

  /**
   * Put "Test connection" beside "Save and start".
   */
  static addTestButton() {
    const apply = document.querySelector("#ns-apply");
    if (!apply || document.querySelector("#ns-test")) return;
    const button = document.createElement("button");
    button.id = "ns-test";
    button.type = "button";
    button.className = "ghost";
    button.textContent = "Test connection";
    button.addEventListener("click", () => {
      AssistantMount.testConnection();
    });
    apply.after(button);
  }

  /**
   * Offer a way to remove the key this browser saved, so switching provider does not mean
   * clearing site data. The runtime keeps the key in memory for the running chat, so the
   * page asks for a reload to start clean.
   */
  static addRemoveKeyButton() {
    const test = document.querySelector("#ns-test");
    if (!test || document.querySelector("#ns-forget")) return;
    const button = document.createElement("button");
    button.id = "ns-forget";
    button.type = "button";
    button.className = "ghost";
    button.textContent = "Remove the saved key";
    button.addEventListener("click", () => {
      AssistantMount.forgetKey();
    });
    test.after(button);
  }

  /**
   * Forget the key saved in this browser: the tab's applied setup and the saved profile it
   * came from. Nothing else on the site is touched.
   */
  static forgetKey() {
    const profile = getSelectedByokProfile(loadByokStore());
    if (profile && profile.id) deleteByokProfile(profile.id);
    saveTabByokSetup(null);
    const keyField = document.querySelector("#ns-key");
    if (keyField) keyField.value = "";
    const routerField = document.querySelector("#ns-router");
    if (routerField) routerField.value = "";
    AssistantMount.keyState = "no key yet";
    AssistantMount.revealProviderRow();
    const status = document.querySelector("#assistant-status");
    if (status) {
      status.textContent = "The key saved in this browser was removed. Choose a provider and add a "
        + "key, or connect one, then reload the page to start a clean chat.";
    }
  }

  /**
   * Make one small request with the visitor's own key, so a bad key or a wrong endpoint
   * says so in a sentence instead of failing silently inside a conversation.
   */
  static async testConnection() {
    const status = document.querySelector("#assistant-status");
    const { key, router, model } = AssistantMount.formSetup();
    const provider = AssistantMount.providerLabel(router);
    if (!key) {
      AssistantMount.keyState = "no key yet";
      status.textContent = "Add your API key in AI model settings first, then select Test connection.";
      return;
    }
    if (!router) {
      AssistantMount.keyState = "no endpoint set";
      status.textContent = "Set the provider URL in Advanced settings, or pick a provider above, then test again.";
      return;
    }
    status.textContent = `Testing ${provider} with your key…`;
    try {
      const response = await fetch(`${router.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: model || undefined,
          messages: [{ role: "user", content: "ping" }],
          max_tokens: 1,
        }),
      });
      const body = await response.text();
      let detail = body.slice(0, 300);
      try {
        const parsed = JSON.parse(body);
        detail = parsed?.error?.message || parsed?.error || parsed?.message || detail;
      } catch {}
      if (response.ok) {
        AssistantMount.keyState = "key works";
        status.textContent = `${provider} answered with your key`
          + `${model ? ` (model ${model})` : ""}. The assistant is ready to use it.`;
        return;
      }
      AssistantMount.keyState = `key refused: HTTP ${response.status}`;
      status.textContent = `${provider} refused the key: HTTP ${response.status} — ${detail}`;
    } catch (error) {
      AssistantMount.keyState = "could not reach the provider";
      status.textContent = `Could not reach ${provider}: ${error.message}`;
    }
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer. This is the same
   * test as the runtime's "API key required" badge in runtime/ui.js.
   *
   * :param engine: The runtime's engine.
   * :return: True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /**
   * Replace the runtime's general first chat message with GREETING. "New chat" keeps the
   * first message, so the greeting stays for the whole visit.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Ask the visitor to confirm actions before they run. One of this page's actions listed
   * in DIALOGS gets this page's dialog. Anything else, such as a partner site's action,
   * gets the runtime's own dialog.
   *
   * :param items: The actions waiting for confirmation, each with action, origin, effect
   *   and arguments.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action, or when a
   *   chat form bundles one of this page's DIALOGS actions with other actions.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    // This page's dialog shows one action with its details and runs the site's own check.
    // A chat form that bundles such an action with others would skip both, so nothing
    // runs.
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // A partner's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names the partner's origin, and this page's check never runs.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        // A dialog would offer a button that cannot work. The runtime runs nothing
        // and gives the agent this reason as an "Error from tool" message.
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline". The runtime
   *   allows the call when this returns nothing.
   */
  static async consent(info) {
    // defaultConsent() adds the card at once. The card has no role, and the stylesheet
    // hides the status line while it waits, so name the card and focus its title.
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    // Answering the card removes its buttons, so focus may fall to the page body.
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that
   * title when focus is in the chat or on the page body, not from the page's own form.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    // tabIndex -1 lets the title take focus. Enter cannot activate a title, so a stray
    // Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words from DIALOGS, the readable
   * details and the exact call. This is plain data, so tests can check it.
   *
   * :param item: An action waiting for confirmation, with action, origin, effect and
   *   arguments.
   * :return: The title, sentence, button labels, details, exact call text and the
   *   site's refusal, if any.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of one irreversible action, such as items, total, name,
   * email and what undoing it would cost, from the page's own read-only operations, so
   * no rule is copied here. When the operation's own check refuses the call, return
   * {refusal: reason}, and review() opens no dialog.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {} when the action has none.
   */
  static reviewDetails(action, args) {
    // TODO: return details for each irreversible action, for example:
    // if (action === "<irreversible_action>") {
    //   const check = App.page.checkOrder(args);
    //   if (!check.ok) {
    //     return {refusal: check.reason};
    //   }
    //   return {
    //     "Items": check.items,
    //     "Total": check.total,
    //     "Name": args.name,
    //   };
    // }
    return {};
  }

  /**
   * Open the confirmation dialog: a question, a plain sentence, the readable details,
   * the exact call under "Technical details", and two buttons.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      // Without readable details, open the exact call, so the visitor still sees it.
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body. A chat form disables its controls when it is sent, so focus can fall to
   * the body, and the next Tab would start at the top of the page.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
