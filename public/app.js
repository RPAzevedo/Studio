// Studio's only script: makes htmx failures and in-flight requests visible.
// htmx ignores 4xx/5xx responses and network errors by default, so without this a failed click does nothing.

(() => {
  const MAX_LENGTH = 300;

  /** A readable reason from a failed request. */
  function reason(detail) {
    const xhr = detail.xhr;
    if (!xhr || xhr.status === 0) return "Can't reach Studio. Is studio serve still running?";
    const body = (xhr.responseText || "").trim().slice(0, MAX_LENGTH);
    return body && !body.startsWith("<") ? body : `Studio returned HTTP ${xhr.status}.`;
  }

  let toastTimer;
  function toast(text) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 8000);
  }

  function errorLine(text) {
    const span = document.createElement("span");
    span.className = "error";
    span.textContent = text;
    return span;
  }

  /** Shows the failure next to what was clicked: the PR's message cell, the repo's PR section, or a toast. */
  function showFailure(evt) {
    const elt = evt.detail.elt;
    const text = reason(evt.detail);

    const row = elt.closest("tr");
    const message = row && row.querySelector(".pull-message");
    if (message) {
      message.replaceChildren(errorLine(text));
      return;
    }

    // The first load of a repo's PRs: replace the spinner, and offer a retry.
    if (elt.hasAttribute("data-pulls")) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "secondary outline retry";
      retry.textContent = "Try again";
      // `source: elt` sends a repeat failure back through this branch. Success or failure replaces the button, so it
      // stays busy until then.
      retry.addEventListener("click", () => {
        retry.disabled = true;
        retry.setAttribute("aria-busy", "true");
        htmx.ajax("GET", elt.getAttribute("hx-get"), { source: elt, target: elt, swap: "innerHTML" });
      });
      const p = document.createElement("p");
      p.append(errorLine(`Could not load PRs: ${text}`), " ", retry);
      elt.replaceChildren(p);
      return;
    }

    toast(text);
  }

  document.addEventListener("htmx:responseError", showFailure);
  document.addEventListener("htmx:sendError", showFailure);

  // Buttons show a spinner while their request runs (hx-disabled-elt disables them).
  document.addEventListener("htmx:beforeRequest", (evt) => {
    if (evt.detail.elt.tagName === "BUTTON") evt.detail.elt.setAttribute("aria-busy", "true");
  });
  document.addEventListener("htmx:afterRequest", (evt) => {
    if (evt.detail.elt.tagName === "BUTTON") evt.detail.elt.removeAttribute("aria-busy");
  });
})();
