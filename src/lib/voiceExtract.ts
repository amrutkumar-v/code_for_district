/**
 * Reads a registration number and a vehicle type out of a spoken transcript. Both are reported only
 * when the words support exactly one answer; otherwise they stay unknown and the officer is asked.
 */
import type { VehicleType } from '../types';

export const VOICE_LANGUAGES = ['en-IN', 'kn-IN', 'hi-IN'] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];
export const MAX_TRANSCRIPT = 4000;

const STATES = new Set('AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TG TN TR TS UK UP WB'.split(' '));

const words = (value: string | number, list: string) => Object.fromEntries(list.split(' ').map((w) => [w, String(value)]));
const digitList = (list: string) => Object.fromEntries(list.split(' ').map((w, i) => [w, String(i)]));

const NUMBERS: Record<string, string> = {
  ...digitList('zero one two three four five six seven eight nine'),
  ...words(0, 'oh nought ಸೊನ್ನೆ ಝೀರೋ ಜೀರೋ शून्य जीरो ज़ीरो'),
  ...words(1, 'ಒಂದು ವನ್ एक वन'),
  ...words(2, 'ಎರಡು ಟೂ दो टू'),
  ...words(3, 'ಮೂರು ತ್ರೀ तीन थ्री'),
  ...words(4, 'ನಾಲ್ಕು ಫೋರ್ चार फोर'),
  ...words(5, 'ಐದು ಫೈವ್ पांच पाँच फाइव'),
  ...words(6, 'ಆರು ಸಿಕ್ಸ್ छह छः सिक्स'),
  ...words(7, 'ಏಳು ಸೆವೆನ್ सात सेवन'),
  ...words(8, 'ಎಂಟು ಏಟ್ आठ एट'),
  ...words(9, 'ಒಂಬತ್ತು ನೈನ್ नौ नाइन'),
  ...Object.fromEntries('ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((w, i) => [w, String(10 + i)])),
  ...words(10, 'ಹತ್ತು'), ...words(11, 'ಹನ್ನೊಂದು'), ...words(12, 'ಹನ್ನೆರಡು'), ...words(13, 'ಹದಿಮೂರು'), ...words(14, 'ಹದಿನಾಲ್ಕು'),
  ...words(15, 'ಹದಿನೈದು'), ...words(16, 'ಹದಿನಾರು'), ...words(17, 'ಹದಿನೇಳು'), ...words(18, 'ಹದಿನೆಂಟು'), ...words(19, 'ಹತ್ತೊಂಬತ್ತು'),
  ...words(10, 'दस'), ...words(11, 'ग्यारह'), ...words(12, 'बारह'), ...words(13, 'तेरह'), ...words(14, 'चौदह'),
  ...words(15, 'पंद्रह'), ...words(16, 'सोलह'), ...words(17, 'सत्रह'), ...words(18, 'अठारह'), ...words(19, 'उन्नीस'),
};
const TENS: Record<string, number> = { twenty: 2, thirty: 3, forty: 4, fifty: 5, sixty: 6, seventy: 7, eighty: 8, ninety: 9 };

/** English letter names as recognisers write them in Kannada and Hindi script. */
const LETTERS: Record<string, string> = Object.fromEntries(
  ([
    ['A', 'ಎ ए'], ['B', 'ಬಿ बी'], ['C', 'ಸಿ सी'], ['D', 'ಡಿ डी'], ['E', 'ಇ ई'], ['F', 'ಎಫ್ एफ'], ['G', 'ಜಿ जी'], ['H', 'ಎಚ್ ಹೆಚ್ एच'],
    ['I', 'ಐ आई'], ['J', 'ಜೆ जे'], ['K', 'ಕೆ के'], ['L', 'ಎಲ್ एल'], ['M', 'ಎಂ ಎಮ್ एम'], ['N', 'ಎನ್ एन'], ['O', 'ಓ ओ'], ['P', 'ಪಿ पी'],
    ['Q', 'ಕ್ಯೂ क्यू'], ['R', 'ಆರ್ आर'], ['S', 'ಎಸ್ एस'], ['T', 'ಟಿ टी'], ['U', 'ಯು यू'], ['V', 'ವಿ वी'], ['W', 'ಡಬ್ಲ್ಯು डब्ल्यू'],
    ['X', 'ಎಕ್ಸ್ एक्स'], ['Y', 'ವೈ वाई'], ['Z', 'ಝೆಡ್ ಜೆಡ್ ಝಡ್ जेड ज़ेड'],
  ] as const).flatMap(([letter, list]) => list.split(' ').map((w) => [w, letter]))
);
// Two letters said or written as one word.
const PAIRS: Record<string, string> = { 'ಕೆಎ': 'KA', 'ಎಬಿ': 'AB', 'केए': 'KA', 'एबी': 'AB' };

/** Words of up to three letters that are ordinary speech, never part of a plate's letter series. */
const STOP = new Set('a an and are at be by car bus for from has in is it no not of on or the to was van we with all one two six ten oh'.split(' '));

function tokens(text: string): string[] {
  const ascii = text
    .replace(/[೦-೯]/g, (d) => String(d.charCodeAt(0) - 0x0ce6))
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    // A pause written as punctuation ends a plate: "... 1234, two passengers".
    .replace(/[,;.!?।](?=\s|$)/g, ' | ');
  // Split on anything that is not a letter, mark or digit, then between Latin letters and digits.
  return ascii.split(/[^\p{L}\p{M}\p{N}|]+/u).flatMap((t) => t.match(/[A-Za-z]+|\d+|\||[^A-Za-z\d|]+/g) ?? []);
}

/** The spoken words as a run of letter and digit pieces; `null` marks a word that cannot belong to a plate. */
function pieces(text: string): (string | null)[] {
  const list = tokens(text);
  const out: (string | null)[] = [];
  let repeat = 1;
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    const w = raw.toLowerCase();
    if (w === 'double' || w === 'ಡಬಲ್' || w === 'डबल') { repeat = 2; continue; }
    if (w === 'triple' || w === 'ಟ್ರಿಪಲ್' || w === 'ट्रिपल') { repeat = 3; continue; }
    let value: string | null = null;
    if (/^\d+$/.test(w)) value = w;
    else if (w in TENS) {
      const unit = NUMBERS[list[i + 1]?.toLowerCase() ?? ''];
      if (unit && unit.length === 1 && unit !== '0') { value = `${TENS[w]}${unit}`; i++; } else value = `${TENS[w]}0`;
    } else if (w in NUMBERS) value = NUMBERS[w];
    else if (PAIRS[raw]) value = PAIRS[raw];
    else if (LETTERS[raw]) value = LETTERS[raw];
    else if (/^[a-z]{1,3}$/.test(w) && (!STOP.has(w) || raw === raw.toUpperCase())) value = w.toUpperCase();
    out.push(value === null ? null : value.repeat(repeat));
    repeat = 1;
  }
  return out;
}

export function extractRegistration(text: string): string | undefined {
  const run = pieces(text);
  const found = new Set<string>();
  for (let start = 0; start < run.length; start++) {
    let joined = '';
    let best: string | undefined;
    let bestEnd = 0;
    for (let end = start; end < run.length && run[end] !== null && joined.length < 11; end++) {
      joined += run[end];
      const m = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{4})$/.exec(joined);
      // Without a letter series the split between district and number must be unambiguous.
      if (m && STATES.has(m[1]) && (m[3] || m[2].length === 2)) {
        best = `${m[1]} ${m[2].padStart(2, '0')} ${m[3] ? `${m[3]} ` : ''}${m[4]}`;
        bestEnd = end;
      }
    }
    // More digits than a plate holds means the words were not a plate after all.
    if (best && !/^\d/.test(run[bestEnd + 1] ?? '')) {
      found.add(best);
      while (start + 1 < run.length && run[start + 1] !== null && !STATES.has(run[start + 1] as string)) start++;
    }
  }
  return found.size === 1 ? [...found][0] : undefined;
}

const TYPES: [VehicleType, RegExp][] = [
  ['Two-Wheeler', /\b(bike|motor ?cycle|scooter|two[- ]wheeler)\b|ಬೈಕ್|ಸ್ಕೂಟರ್|ದ್ವಿಚಕ್ರ|बाइक|स्कूटर/i],
  ['Auto-Rickshaw', /\b(auto(?:[- ]?rickshaw)?)\b|ಆಟೋ|ऑटो/i],
  ['Goods Carrier', /\b(goods (?:vehicle|carrier)|tempo|pick ?up)\b|ಸರಕು ವಾಹನ|ಟೆಂಪೋ|टेम्पो/i],
  ['Truck', /\b(truck|lorry)\b|ಲಾರಿ|ಟ್ರಕ್|ट्रक/i],
  ['Bus', /\bbus\b|ಬಸ್|बस(?![\p{L}\p{M}])/iu],
  ['SUV', /\bsuv\b|ಎಸ್‌?ಯುವಿ|एसयूवी/i],
  ['Car', /\bcar\b|ಕಾರ(?:ು|್)|कार(?![\p{L}\p{M}])/iu],
];

export function extractVehicleType(text: string): VehicleType | undefined {
  const hits = TYPES.filter(([, re]) => re.test(text));
  return hits.length === 1 ? hits[0][0] : undefined;
}
