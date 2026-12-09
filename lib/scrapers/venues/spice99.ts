import type { DateTime } from "luxon";

import { IMAGE_EXACT_HOSTS } from "../../image-url";
import { inRange, parseDt } from "../dates";
import { makeEvent } from "../events";
import { stripTags } from "../html";
import { httpRequest } from "../http";
import { isCancelled } from "../text";
import type { ScrapedEvent } from "../types";

const RA = "https://ra.co";
const LIVE = /\(\s*live\s*\)|\b(?:live\s+(?:act|set|band|performance)|spelar live|livekonsert|konsert|concert)\b/i;

type RaEvent = {
  id: string;
  title: string;
  startTime: string;
  content?: string | null;
  lineup?: string | null;
  flyerFront?: string | null;
  images?: { filename?: string | null; type?: string }[] | null;
};

function liveakter(text: string): string[] {
  const namn = [...text.matchAll(/(?:^|[,;\n])\s*([^,;\n]+?)\s*\(\s*live\s*\)/gi)]
    .map((träff) => träff[1].trim())
    .filter((akt) => akt && !/^secret live act$|^secret act$/i.test(akt));
  return [...new Set(namn)];
}

function affischUrl(rad: RaEvent): string {
  const affischer = [
    rad.flyerFront,
    ...((rad.images ?? []).filter((bild) => bild.type === "FLYERFRONT").map((bild) => bild.filename)),
  ];
  for (const affisch of affischer) {
    const sökväg = affisch?.trim();
    if (!sökväg) continue;
    const url = URL.parse(sökväg.replace(/^(images|static)\.ra\.co\//i, "https://$&"), "https://images.ra.co/");
    if (url?.protocol === "https:" && IMAGE_EXACT_HOSTS.includes(url.host)) return url.href;
  }
  return "";
}

export async function fetch(start: DateTime, end: DateTime): Promise<ScrapedEvent[]> {
  const body = await httpRequest(`${RA}/graphql`, {
    data: JSON.stringify({
      query: `query Spice99 {
        venue(id: 273733) {
          events(type: FROMDATE, limit: 100) {
            id title startTime content lineup flyerFront
            images { filename type }
          }
        }
      }`,
    }),
    contentType: "application/json",
    extraHeaders: { Accept: "application/json", Referer: `${RA}/clubs/273733` },
  });
  const svar: {
    data?: { venue?: { events?: (RaEvent | null)[] } };
    errors?: { message?: string }[];
  } = JSON.parse(body);
  const listningar = svar.data?.venue?.events;
  if (svar.errors?.length || !Array.isArray(listningar)) {
    throw new Error(`Resident Advisor: ${svar.errors?.[0]?.message || "evenemangslistan saknas"}`);
  }

  const evenemang = new Map<string, ScrapedEvent>();
  for (const rad of listningar) {
    if (!rad?.title || !/^\d+$/.test(rad.id)) continue;
    const tid = parseDt(rad.startTime);
    if (!tid || !inRange(tid, start, end)) continue;
    const program = stripTags(rad.lineup);
    const text = [program, stripTags(rad.content)].filter(Boolean).join(" ");
    if (!LIVE.test(`${rad.title} ${text}`) || isCancelled(rad.title, text)) continue;

    const akter = liveakter(program);
    const rubrik = akter.join(" + ") || liveakter(rad.title.replace(/^spice\s*99\s*:\s*/i, "")).join(" + ") || rad.title;
    const konsert = makeEvent("spice99", "Spice 99", rubrik, tid, `${RA}/events/${rad.id}`, {
      image: affischUrl(rad),
      text,
    });
    evenemang.set(konsert.id, konsert);
  }
  return [...evenemang.values()];
}
