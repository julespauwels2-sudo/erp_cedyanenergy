/* =========================================================
   CEDYAN ENERGY — Connexion par code (pros, équipe, QG)
   Les messageries pro (Microsoft 365, antivirus) ouvrent les liens reçus pour les vérifier :
   un lien de connexion classique était grillé avant que la personne clique.
   Maintenant : un code, ou un bouton qui ne sert qu'au clic d'un humain.
   ========================================================= */
(function () {
  "use strict";
  // Site : config.js. QG : window.QG_SUPA, défini avant l'appel.
  const conf = () => ((window.CEDYAN_CONFIG || {}).supabase || window.QG_SUPA || {});
  const params = new URLSearchParams(location.search);
  const jeton = params.get("acces");
  // Lien Supabase déjà grillé (ancien e-mail) : Supabase renvoie #error_code=otp_expired
  const lienMort = /error_code=otp_expired|error=access_denied/.test(location.hash);
  if (lienMort) try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}

  async function envoyer(email, espace, retour) {
    const SB = conf();
    const r = await fetch(SB.url + "/functions/v1/acces", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SB.anonKey, Authorization: "Bearer " + SB.anonKey },
      body: JSON.stringify({ email: String(email || "").trim().toLowerCase(), espace, retour: retour || location.origin + location.pathname })
    });
    if (!r.ok) throw new Error("envoi");
    return true;
  }
  async function verifierCode(sb, email, code) {
    const token = String(code || "").replace(/\D/g, "");
    if (token.length < 6 || token.length > 10) throw new Error("Tapez le code reçu par e-mail (8 chiffres).");
    let { error } = await sb.auth.verifyOtp({ email: String(email).trim().toLowerCase(), token, type: "email" });
    if (error) ({ error } = await sb.auth.verifyOtp({ email: String(email).trim().toLowerCase(), token, type: "magiclink" }));
    if (error) throw new Error(/expired|invalid/i.test(error.message) ? "Code incorrect ou expiré. Demandez-en un nouveau." : error.message);
    try { localStorage.setItem("cedyan_definir_mdp", "1"); } catch (e) {}
    return true;
  }
  async function utiliserJeton(sb) {
    let { error } = await sb.auth.verifyOtp({ token_hash: jeton, type: "email" });
    if (error) ({ error } = await sb.auth.verifyOtp({ token_hash: jeton, type: "magiclink" }));
    params.delete("acces");
    const reste = params.toString();
    try { history.replaceState(null, "", location.pathname + (reste ? "?" + reste : "") + location.hash); } catch (e) {}
    if (error) throw new Error("Ce bouton a expiré ou a déjà servi. Saisissez votre e-mail et demandez un nouveau code.");
    try { localStorage.setItem("cedyan_definir_mdp", "1"); } catch (e) {}
    return true;
  }
  // Fenêtre « Me connecter » : le jeton n'est utilisé qu'au clic (un robot qui charge la page ne clique pas)
  function proposerJeton(sb, apres) {
    if (!jeton) return false;
    const d = document.createElement("div");
    d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true");
    d.style.cssText = "position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:rgba(8,23,13,.62);padding:16px";
    d.innerHTML = `<div style="background:#fff;border-radius:20px;padding:26px 24px;max-width:400px;width:100%;font:16px/1.45 Inter,system-ui,sans-serif;color:#16241a;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.3)">
      <div style="font-size:40px;line-height:1">🔑</div>
      <h2 style="margin:10px 0 6px;font-size:1.3rem">Connexion à votre espace</h2>
      <p style="margin:0 0 16px;color:#56665b">Cliquez pour vous connecter. Vous pourrez ensuite choisir votre mot de passe.</p>
      <button type="button" data-oui style="min-height:50px;width:100%;border:0;border-radius:999px;background:#fbbb10;color:#16241a;font:inherit;font-weight:800;cursor:pointer">Me connecter</button>
      <p data-msg style="min-height:1.2em;margin:12px 0 0;color:#b42318;font-weight:600"></p></div>`;
    document.body.appendChild(d);
    const b = d.querySelector("[data-oui]"), m = d.querySelector("[data-msg]");
    b.addEventListener("click", async () => {
      b.disabled = true; b.textContent = "Connexion…";
      try { await utiliserJeton(sb); d.remove(); apres && apres(); }
      catch (e) { m.textContent = e.message; b.textContent = "Fermer"; b.disabled = false; b.onclick = () => d.remove(); }
    }, { once: true });
    setTimeout(() => b.focus(), 50);
    return true;
  }
  window.CedyanAcces = { envoyer, verifierCode, proposerJeton, aUnJeton: !!jeton, lienMort };
})();
