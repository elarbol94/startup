import type { AssistantDraft, AssistantRequest, AssistantSection } from "./presentation-assistant-model";

const copy = {
  en: {
    group: "Related ideas", mindmap: "Mind map", summary: "Selection summary", assumptions: "Assumptions and questions",
    outline: "Presentation outline", notes: "Speaker notes", pitch: "Pitch feedback", executive: "Executive summary",
    clarify: "Clarify the goal", audience: "Audience and needs", evidence: "Evidence and risks", next: "Next steps",
    goalPrompt: "What should this achieve?", audiencePrompt: "Who is affected and what do they need?",
    evidencePrompt: "What would support or challenge this?", nextPrompt: "What is the first action and who owns it?",
    key: "Key points", decision: "Decision and follow-up", assumptionsToTest: "Assumptions to test", questions: "Open questions",
    ask: "What evidence supports this point?", measure: "How will we measure whether the approach works?",
    boundaries: "What conditions could change the decision?", check: "Check whether this point is supported or still an assumption.",
    purpose: "Purpose and audience", takeaway: "Main takeaway", action: "Decision and next steps",
    open: "Open by stating the purpose in a sentence. Explain why it matters to this audience.",
    support: "Expand on each point with a concrete example or source the audience can verify.",
    close: "Say what should happen next. If a decision is needed, state it explicitly and pause for questions.",
    introduce: "Introduce this point in your own words.", connect: "Relate it to the audience’s goal, then bridge to the next point.",
    evidencePresent: "Connect the numbers to their source and explain how their scale supports the argument.",
    evidenceMissing: "Support the main claim with a verifiable metric, example or comparison.",
    actionPresent: "Check that the requested next step names an owner and a timeframe.",
    actionMissing: "End with one explicit request or decision. Name who should act and when.",
    checkOpening: "Open with the stakes for your audience and state the benefit in plain language.",
    needsEvidence: "Add the strongest verified evidence and explain why it matters.",
  },
  de: {
    group: "Verwandte Ideen", mindmap: "Mindmap", summary: "Zusammenfassung der Auswahl", assumptions: "Annahmen und offene Fragen",
    outline: "Präsentationsentwurf", notes: "Sprechernotizen", pitch: "Pitch-Feedback", executive: "Management-Zusammenfassung",
    clarify: "Ziel klären", audience: "Zielgruppe und Bedürfnisse", evidence: "Belege und Risiken", next: "Nächste Schritte",
    goalPrompt: "Was soll erreicht werden?", audiencePrompt: "Wer ist betroffen und was braucht diese Gruppe?",
    evidencePrompt: "Was würde diese Idee stützen oder widerlegen?", nextPrompt: "Was ist der erste Schritt und wer übernimmt ihn?",
    key: "Kernaussagen", decision: "Entscheidung und Folgemaßnahmen", assumptionsToTest: "Annahmen zur Prüfung", questions: "Offene Fragen",
    ask: "Welche Belege stützen diese Aussage?", measure: "Woran erkennen wir, ob der Ansatz funktioniert?",
    boundaries: "Welche Bedingungen könnten die Entscheidung ändern?", check: "Prüfen, ob diese Aussage belegt ist oder noch eine Annahme darstellt.",
    purpose: "Ziel und Zielgruppe", takeaway: "Kernaussage", action: "Entscheidung und nächste Schritte",
    open: "Mit einem Satz zum Ziel beginnen. Erklären, warum es für die Zielgruppe wichtig ist.",
    support: "Jeden Punkt mit einem konkreten Beispiel oder einer überprüfbaren Quelle erläutern.",
    close: "Den nächsten Schritt benennen. Eine notwendige Entscheidung klar aussprechen und Fragen zulassen.",
    introduce: "Diesen Punkt in eigenen Worten einführen.", connect: "Den Bezug zum Ziel der Zuhörenden herstellen und zum nächsten Punkt überleiten.",
    evidencePresent: "Die Quelle der Zahlen nennen und erklären, wie ihre Größenordnung die Aussage stützt.",
    evidenceMissing: "Die Hauptaussage mit einer überprüfbaren Kennzahl, einem Beispiel oder einem Vergleich belegen.",
    actionPresent: "Prüfen, ob die gewünschte Maßnahme eine zuständige Person und einen Zeitrahmen nennt.",
    actionMissing: "Mit einer konkreten Bitte oder Entscheidung abschließen. Zuständigkeit und Termin nennen.",
    checkOpening: "Zu Beginn erklären, worum es für die Zielgruppe geht und welchen Nutzen der Vorschlag bringt.",
    needsEvidence: "Den stärksten überprüften Beleg ergänzen und seine Bedeutung erklären.",
  },
} as const;

const stopWords = new Set("about again also and are been both can could does each first for from had has have here how idea ideas into just like more most must new next not one only our over should some than that the their them then there these they this those through too use used very want was were what when where which who will with would you your aber als auch auf aus bei bis das dass dem den der des die diese dieser doch durch eine einem einen einer eines erste etwas fur gibt haben hier ich ihr ihre ihnen ihrer immer ist kann kein konnen man mehr mit nach nicht noch nur oder sein seine sich sie sind soll uber und uns unser unter vom von vor war was weil wenn werden wie wird wir wo wurde zum zur".split(" "));
const assumptionCue = /\b(assum\w*|expect\w*|believ\w*|likely|should|probably|hypothes\w*|annahm\w*|erwart\w*|glaub\w*|vermut\w*|wahrscheinlich|sollte\w*|hypothese\w*)\b/i;
const actionCue = /\b(next steps?|decision|approve|decide|recommend\w*|owner|deadline|launch|nächste\w*|entscheidung\w*|beschl\w*|empfehl\w*|zuständig\w*|frist\w*|starten)\b/i;

function clip(value: string, limit: number) {
  const clean = value.trim();
  if (clean.length <= limit) return clean;
  const end = clean.lastIndexOf(" ", limit - 1);
  return `${clean.slice(0, end > limit * 0.6 ? end : limit - 1).trimEnd()}…`;
}

function section(title: string, lines: string[] = [], notes = "", keys: string[] = []): AssistantSection {
  return { title: clip(title, 120), lines: lines.filter(Boolean).slice(0, 6).map((line) => clip(line, 240)), notes, keys };
}

function terms(text: string) {
  return (text.match(/[\p{L}\p{N}]+/gu) ?? []).flatMap((word) => {
    const normalized = word.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
    if (normalized.length < 3 || stopWords.has(normalized)) return [];
    const stem = normalized.length > 6 ? normalized.replace(/(?:ing|ern|en|er|es|s|e)$/, "") : normalized;
    return [{ word, stem }];
  });
}

function splitText(text: string) {
  return text.split(/\n+|(?<=[.!?])\s+|;\s+/u).map((line) => line.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/u, "").trim()).filter(Boolean);
}

function textPoints(request: AssistantRequest) {
  const lines = [request.prompt, ...request.sources.map(({ text }) => text)].flatMap(splitText);
  return [...new Map(lines.map((line) => [line.toLowerCase(), line])).values()];
}

function keyPoints(lines: string[], count: number) {
  const topics = lines.map((line) => new Set(terms(line).map(({ stem }) => stem)));
  const frequencies = new Map<string, number>();
  for (const topic of topics) for (const term of topic) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  const ranked = topics.map((topic, index) => ({ index, score: [...topic].reduce((sum, term) => sum + (frequencies.get(term) ?? 1) - 1, 0) / Math.max(1, topic.size) + (index === 0 ? 0.5 : 0) }));
  return ranked.sort((a, b) => b.score - a.score).slice(0, count).sort((a, b) => a.index - b.index).map(({ index }) => lines[index]);
}

function localGroups(request: AssistantRequest) {
  const remaining = new Set(request.sources.map(({ key }) => key));
  const topics = new Map<string, { label: string; keys: Set<string> }>();
  for (const { key, text } of request.sources) {
    for (const { word, stem } of terms(text)) {
      const topic = topics.get(stem) ?? { label: word, keys: new Set<string>() };
      topic.keys.add(key);
      topics.set(stem, topic);
    }
  }
  const result: AssistantSection[] = [];
  while (remaining.size >= 2 && result.length < 6) {
    const candidates = [...topics.values()].map(({ label, keys }) => ({ label, keys: [...keys].filter((key) => remaining.has(key)) }));
    const best = candidates.sort((a, b) => b.keys.length - a.keys.length || b.label.length - a.label.length)[0];
    if (!best || best.keys.length < 2) break;
    best.keys.forEach((key) => remaining.delete(key));
    result.push(section(best.label[0].toLocaleUpperCase(request.locale) + best.label.slice(1), [], "", best.keys));
  }
  return result;
}

function localMindmap(prompt: string, t: typeof copy.en | typeof copy.de) {
  const heading = prompt.match(/^([^:\n]{2,100}):\s*([\s\S]+)$/);
  const topics = (heading?.[2] ?? prompt).split(/[\n;•]+|(?<=[.!?])\s+|,\s+/u).map((line) => line.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);
  const main = clip(heading?.[1] ?? topics[0] ?? prompt, 80);
  const branches = heading ? topics : topics.slice(1);
  if (branches.length >= 2) return { title: main, sections: branches.slice(0, 6).map((line) => {
    const [title, ...details] = line.split(/\s*[:–]\s*/u);
    return details.length ? section(title || line, details.slice(0, 2)) : section(clip(line, 75), line.length > 75 ? [line] : []);
  }) };
  return { title: main, sections: [
    ...branches.map((line) => section(line)), section(t.clarify, [t.goalPrompt]), section(t.audience, [t.audiencePrompt]),
    section(t.evidence, [t.evidencePrompt]), section(t.next, [t.nextPrompt]),
  ] };
}

export function generateLocalAssistantDraft(request: AssistantRequest): AssistantDraft {
  const t = copy[request.locale];
  const title = t[request.mode];
  const lines = textPoints(request);
  const actions = lines.filter((line) => actionCue.test(line));
  const points = keyPoints(lines, 4);
  switch (request.mode) {
    case "group": return { title, sections: localGroups(request) };
    case "mindmap": return localMindmap(request.prompt, t);
    case "summary": return { title, sections: [section(t.key, points)] };
    case "assumptions": {
      const assumptions = lines.filter((line) => assumptionCue.test(line) && !line.endsWith("?"));
      const questions = lines.filter((line) => line.endsWith("?"));
      return { title, sections: [
        section(t.assumptionsToTest, assumptions.length ? assumptions.slice(0, 4) : [clip(points[0], 120), t.check]),
        section(t.questions, [...questions.slice(0, 3), t.ask, t.measure, t.boundaries]),
      ] };
    }
    case "outline": {
      const opening = points[0];
      const support = points.slice(1);
      return { title, sections: [
        section(t.purpose, [opening], t.open),
        section(t.takeaway, support.length ? support : [t.needsEvidence], t.support),
        section(t.action, actions.length ? actions.slice(0, 3) : [t.nextPrompt], t.close),
      ] };
    }
    case "notes": return { title, sections: request.sources.map(({ key, text }) => {
      const [heading, ...points] = splitText(text);
      return section(heading || text, [], [t.introduce, ...keyPoints(points.length ? points : [heading || text], 3).map((line) => clip(line, 200)), t.connect].join("\n"), [key]);
    }) };
    case "pitch": return { title, sections: [
      section(t.purpose, [clip(points[0], 120), t.checkOpening]),
      section(t.evidence, [lines.some((line) => /\b\d/.test(line)) ? t.evidencePresent : t.evidenceMissing]),
      section(t.action, [actions.length ? t.actionPresent : t.actionMissing]),
    ] };
    case "executive": return { title, sections: [
      section(t.key, points.filter((line) => !actions.includes(line)).length ? points.filter((line) => !actions.includes(line)) : points.slice(0, 1)),
      ...(actions.length ? [section(t.decision, actions.slice(0, 4))] : []),
    ] };
  }
}
