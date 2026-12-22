// Körs av GitHub två gånger om dagen och skickar notiser via ntfy.
//   node koll.js          kolla och skicka notis om något ändrats
//   node koll.js --visa   visa läget, skicka inget
//   node koll.js --test   skicka en testnotis
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hamta, bedom, jamfor, beskriv, dagtext, tolkaPos, NIVA, PLATSER } from "./logik.js";

const FIL = new URL("./astrokoll_state.json", import.meta.url);
const AMNE = (process.env.NTFY_TOPIC ?? "").trim();
const [agare, repo] = (process.env.GITHUB_REPOSITORY ?? "").split("/");
const flagga = process.argv[2];

async function skicka({ titel, text, tagg, prio }) {
  if (!AMNE) throw new Error("NTFY_TOPIC saknas. Lägg till hemligheten i repots inställningar.");
  const r = await fetch("https://ntfy.sh", {
    method: "POST", signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      topic: AMNE, title: titel, message: text, tags: [tagg], priority: prio,
      ...(repo && { click: `https://${agare.toLowerCase()}.github.io/${repo}/` }),
    }),
  });
  if (!r.ok) throw new Error(`ntfy svarade ${r.status}: ${await r.text()}`);
}

if (flagga === "--test") {
  await skicka({ titel: "Astrokoll fungerar", text: "Du får en notis här när en klar kväll är på väg.", tagg: "telescope", prio: 3 });
  console.log("Testnotis skickad.");
} else {
  const nu = Math.floor(Date.now() / 1000);
  const pos = tolkaPos(process.env.HEM_POS), hem = { ...PLATSER[0], ...pos };
  console.log(pos ? "Använder den exakta hemmaplatsen." : "HEM_POS saknas eller är ogiltig, använder ungefärlig plats.");
  const data = await hamta(hem);
  data.fel.forEach(f => console.log("Varning, " + f));
  if (Object.keys(data.modeller).length < 2) throw new Error("För få modeller gick att hämta.");
  const kvallar = bedom(data, nu, hem);
  for (const k of kvallar) console.log(`${dagtext(k.datum)}: ${NIVA[k.niva]}. ${beskriv(k).replaceAll("\n", ". ")}`);
  if (!kvallar.length) console.log("Inga tillräckligt mörka kvällar den här veckan.");
  if (flagga !== "--visa") {
    const gammal = existsSync(FIL) ? JSON.parse(readFileSync(FIL, "utf8")) : {};
    const { notiser, state } = jamfor(kvallar, gammal.kvallar ?? {}, nu);
    for (const n of notiser) await skicka(n);
    // Tidsstämpeln ger en ändring varje gång, så att GitHub inte pausar schemat som inaktivt
    writeFileSync(FIL, JSON.stringify({ senast: new Date().toISOString(), kvallar: state }, null, 1) + "\n");
    console.log(`${notiser.length} notis(er) skickade.`);
  }
}
