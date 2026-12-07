(() => {
  const screen = document.querySelector("#screen-agent");
  if (!screen) return;

  const skills = [
    { id: "customer-reply", name: "Customer reply draft", prompt: "Draft a warm, concise reply to a general product enquiry. Ask which product and area. Do not invent prices, stock, delivery times, or order status. Do not send the reply." },
    { id: "content-ideas", name: "Content ideas", prompt: "Suggest three practical social content ideas for F.A Vision Enterprise aimed at customers in Ghana. Use only the verified business facts below. Avoid unsupported claims. Do not publish anything." },
    { id: "business-brief", name: "Business brief", prompt: "Turn the business question below into a concise brief with known facts, unknowns to confirm, and three safe next steps. Do not create or change records." },
    { id: "nuxiva-local", name: "Nuxiva local bridge", prompt: "Turn this request into a safe Nuxiva/OpenJarvis integration plan. Use local-first services, Nuxiva modules, MCP tools and approval gates. Do not claim to have started Linux services, connected a cloud model, changed hardware, or performed an action. Keep execution on local loopback endpoints unless the user explicitly approves another host." }
  ];
  const facts = "Verified business facts: F.A Vision Enterprise. WhatsApp: 020 747 3267. Showroom: Odorkor. Printing press: Omanjor. Service areas include Accra, Tema, and Kasoa. Do not invent business hours, product prices, stock, delivery dates, or order status.";
  const $ = selector => screen.querySelector(selector);
  const form = $("#agent-form");
  const input = $("#agent-prompt");
  const output = $("#agent-output");
  const run = $("#agent-run");
  const skillsNode = $("#agent-skills");
  const modelSelect = $("#agent-model");
  const status = text => { output.textContent = text; };
  const modelNames = { gemini: "Gemini", openai: "ChatGPT (OpenAI)", claude: "Claude" };
  let modelAvailable = false;

  async function loadModels() {
    modelAvailable = false;
    modelSelect.disabled = true;
    run.disabled = true;
    modelSelect.innerHTML = '<option value="">Loading configured models…</option>';
    try {
      const result = await window.FAV_ADMIN.backendSigned({ action: "ai_status" });
      if (!result || !result.ok) throw new Error(result && result.error === "signed_out" ? "Sign in again to check chat models." : "Could not read configured chat models.");
      const providers = result.providers || {};
      const configured = Object.keys(modelNames).filter(id => providers[id] && providers[id].configured);
      modelSelect.innerHTML = Object.keys(modelNames).map(id => {
        const provider = providers[id] || {};
        const detail = provider.configured ? (provider.model || "configured") : "not configured";
        return `<option value="${id}"${provider.configured ? "" : " disabled"}>${modelNames[id]} · ${detail}</option>`;
      }).join("");
      const preferred = configured.includes(modelSelect.value) ? modelSelect.value : configured.includes(result.primary) ? result.primary : configured[0] || "";
      modelSelect.value = preferred;
      modelAvailable = configured.length > 0;
      modelSelect.disabled = !modelAvailable;
      run.disabled = !modelAvailable;
      if (!configured.length) status("No chat model is configured. Add GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in Apps Script Script Properties, then refresh models.");
      return configured.length
        ? { ok: true, count: configured.length }
        : { ok: false, error: "No chat model is configured." };
    } catch (error) {
      modelSelect.innerHTML = '<option value="">Models unavailable</option>';
      run.disabled = true;
      status("Could not load chat models: " + error.message);
      return { ok: false, error: "Could not load chat models: " + error.message };
    }
  }

  async function refreshUpdates(button) {
    button.disabled = true;
    status("Checking for updated extension scripts and refreshing configured AI models…");
    try {
      const requestId = `agent-refresh-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const addon = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          window.removeEventListener("message", receive);
          reject(new Error("No FA Vision Edge extension responded. Open this admin page in Edge with the add-on enabled."));
        }, 12000);
        function receive(event) {
          if (event.source !== window || event.origin !== location.origin ||
              !event.data || event.data.type !== "favauto-status" || event.data.requestId !== requestId) return;
          clearTimeout(timer);
          window.removeEventListener("message", receive);
          resolve(event.data.status || {});
        }
        window.addEventListener("message", receive);
        window.postMessage({ type: "favauto-recheck", requestId }, location.origin);
      });
      const models = await loadModels();
      const results = [];
      if (addon.error) results.push("Extension refresh reported: " + addon.error);
      else results.push(`Hosted extension scripts checked (${addon.mode || "unknown"}${addon.version ? " v" + addon.version : ""}).`);
      if (models.ok) results.push(`Configured AI model list refreshed (${models.count} available).`);
      else results.push(models.error);
      status(results.join(" ") + " This does not update the Edge extension package or download/upgrade a local model.");
    } catch (error) {
      status("Could not complete the update check: " + error.message);
    } finally {
      button.disabled = false;
    }
  }

  function open() {
    document.querySelectorAll(".screen").forEach(node => { node.hidden = node !== screen; });
    const top = document.querySelector("#top-actions");
    if (top) top.hidden = false;
    window.scrollTo(0, 0);
    if (location.hash !== "#agent") history.replaceState(null, "", "#agent");
    loadModels();
  }

  skillsNode.innerHTML = skills.map(skill => `<button class="btn btn-ghost btn-sm" type="button" data-agent-skill="${skill.id}">${skill.name}</button>`).join("");

  document.addEventListener("click", event => {
    if (event.target.closest("[data-agent]")) {
      event.preventDefault();
      open();
      return;
    }
    const skillButton = event.target.closest("[data-agent-skill]");
    if (skillButton && screen.contains(skillButton)) {
      const skill = skills.find(item => item.id === skillButton.dataset.agentSkill);
      if (skill) {
        input.value = `${skill.prompt}\n\nBusiness question or context (do not include customer or sensitive information):`;
        input.focus();
        status("Skill prompt loaded. Review it and add only non-sensitive context before running.");
      }
      return;
    }
    if (event.target.closest("#agent-clear")) {
      input.value = "";
      status("");
      return;
    }
    if (event.target.closest("#agent-model-refresh")) {
      loadModels();
      return;
    }
    const updateButton = event.target.closest("#agent-updates-refresh");
    if (updateButton && screen.contains(updateButton)) {
      refreshUpdates(updateButton);
    }
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const prompt = input.value.trim();
    if (!prompt) {
      status("Enter a prompt before running the assistant.");
      return;
    }
    if (!modelAvailable || !modelSelect.value) {
      status("Choose a configured chat model before running the assistant.");
      return;
    }
    run.disabled = true;
    status("Asking FA Vision AI…");
    try {
      const result = await window.FAV_ADMIN.backendSigned({
        action: "muse",
        mode: "assistant",
        provider: modelSelect.value,
        messages: [{ role: "user", text: `${facts}\n\n${prompt.slice(0, 3000)}\n\nReturn a draft or advice only. Do not claim to have sent messages, changed settings, or performed actions.` }]
      });
      if (!result || !result.ok) throw new Error(result && result.error ? result.error : "The AI did not return a response.");
      const answer = String(result.text || "").trim();
      if (!answer) throw new Error("The AI returned an empty response.");
      status(answer.slice(0, 6000));
    } catch (error) {
      status("AI request failed: " + error.message);
    } finally {
      run.disabled = !modelAvailable;
    }
  });
})();
