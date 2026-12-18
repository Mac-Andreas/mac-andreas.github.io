// What a server is, read from the free text it publishes: its genre (from its
// gamemode text, then its name) and its language (from its language text).
// Rules only: one table for genres, one for languages, both read top to bottom,
// the first match wins. Nothing is looked up; a server that matches nothing is
// "Other" (genre) or "Unrecognised" (language), and the Playerbase pane lists
// what is left there so the tables can be improved.
(() => {
  // Text typed in Windows-1251 (Russian) but published as Latin-1 arrives as
  // "Àêöèÿ"; read it back as Cyrillic so the rules can see the words.
  const cyr = (s) => {
    const letters = s.replace(/[^A-Za-z\u00C0-\u00FF]/g, '');
    const high = letters.replace(/[A-Za-z]/g, '').length;
    if (high < 4 || high < letters.length * 0.6) return s;
    return s.replace(/[\u00C0-\u00FF]/g, (c) => String.fromCharCode(0x0410 + c.charCodeAt(0) - 0xC0));
  };
  const clean = (s) => cyr(String(s ?? '')).replace(/\s+/g, ' ').trim();

  // ── genres ─────────────────────────────────────────────────────────────────
  // [genre, what it is, a pattern over the gamemode text and the name].
  // A text that names one or two kinds is the kind it names first ("Zombie RP"
  // is Zombie and survival, "DM/RPG" is Deathmatch); one that lists three or
  // more ("Stunt/DM/Race/Freeroam") is "Mixed modes".
  const GENRES = [
    ['Default or test script', 'The scripts a server ships with, or a server being set up',
      /\b(grand larceny|blank script|bare script|rivershell|lvdm|test ?server|testing|textdraw editor|map ?editor|tstudio|texture studio|lobby)\b|^(open\.?mp|omp)\s*v?[\d. ]*$/i],
    ['Battle royale', 'Last player standing on a shrinking map', /battle\s*royale|\bpubg\b|hunger\s*games/i],
    ['Zombie and survival', 'Zombies, survival, post-apocalypse', /zombie|zombi|\bsurviv|apocalyp|\bdayz\b|stalker|s\.t\.a\.l\.k\.e\.r|fallout|infect|выжив|зомби/i],
    ['Cops and robbers', 'Police against criminals', /cops?\s*(and|&|n|vs\.?|\/)?\s*robbers?|\bcnr\b|\bcdc\b|copchase|cop\s*chase|pol[ií]cia\s*(e|y|vs)\s*ladr|\bpvl\b/i],
    ['Prison and jail', 'Prison life and escapes', /prison|jail\s*break|jailbreak|\bcarcel\b|тюрьм/i],
    ['Trucking and jobs', 'Lorry driving and other work', /truck|trucking|\bcamion|caminh|convoy|\btaxi\b|\bbus\s*sim/i],
    ['Gang wars and turf', 'Gangs fighting over territory', /gang\s*-?\s*wars?|gangwar|turf|\bgw\b|ghetto|\bcapture\b|territor|банд/i],
    ['Derby', 'Destruction derby', /\bderby\b|demolition/i],
    ['Parkour', 'Running and climbing courses', /parkour|\bobby\b|obstacle/i],
    ['Racing, stunts and drift', 'Races, stunt maps and drifting', /\brac(e|es|ing|er)\b|\bstunt|\bdrift|\bdrag\b|speedrun|\bcorrida|гонк|дрифт/i],
    ['Attack and defend', 'Team rounds: attack and defend, clan matches', /\ba\s*\/\s*d\b|\baad\b|att(ack)?\s*-?\s*(and|&|n)?\s*-?\s*def(en[cs]e|end)?|\bbase\s*(vs|\/)\s*arena|\bcw\b|clan\s*war|\bsw\s*:|secret weapon|\bbattlegrounds?\b/i],
    ['Deathmatch', 'Fighting: deathmatch, team deathmatch, arenas, duels', /death\s*-?\s*match|\bt?dm\b|\bpvp\b|\bffa\b|\barena\b|gun\s*game|\bduel|\bdeagle\b|\bc-?bug|\bsniper\b|\bwar(s|fare)?\b|\bskill\b|\bfight|mata-?mata|\bx1\b|битв|\bkill/i],
    ['Minigames', 'Many small games in one server', /mini\s*-?\s*games?|multi\s*-?\s*games?|multigame|\bmg\b|\bparty\b|\bfun\b|\barcade\b|hide\s*(and|&|n)\s*seek|\bfallout\s*game/i],
    ['Freeroam', 'Open play: no set goal', /free\s*-?\s*roam|freeroam|\bfr\b|sandbox|\bfree\b|\bstunt\s*\/\s*dm\b|\buif\b|свобод/i],
    ['Roleplay', 'Playing a character in a city: roleplay, RPG, real life',
      // (also: an acronym ending in RP or RPG, as in "AMRP v2.8"; "city" and
      // "life" servers; and the "… RUSSIA" servers, which are roleplay projects)
      /role\s*-?\s*play|roleplay|\brp\b|\brpg\b|\bmmorpg\b|:rp|\brol\b|juego de rol|real\s*-?\s*life|reallife|\blife\b|\bcity\b|\bmafia\b|\bcounty\b|\bstories\b|nhap vai|ролев|рп\b|\brussia\b/i,
      /\b[A-Z][A-Za-z]{0,5}RPG?\b/],
  ];
  const MIXED = 'Mixed modes', OTHER = 'Other';
  // A gamemode that is only a version, a date or "Unknown" says nothing; the name decides.
  const SAYS_NOTHING = /^(v(er(sion)?)?\.?\s*)?[\d.]+\w{0,3}([\s\-:(/].*)?$|^build\b|^\d{1,2}[./ ]\w+[./ ]\d{2,4}|^[a-z]{0,3}\s*\d+(\.\d+)+|^(unknown|release|beta|none|-+)$/i;
  // The kinds a text names, in the order it names them.
  const kindsIn = (text) => {
    const hits = [];
    GENRES.forEach(([name, , re, exact], order) => {
      const m = re.exec(text) || (exact && exact.exec(text));
      if (m) hits.push({ name, at: m.index, order });
    });
    return hits.sort((a, b) => a.at - b.at || a.order - b.order);
  };
  const genreOf = (text) => {
    const hits = kindsIn(text);
    if (!hits.length) return null;
    return hits.length >= 3 ? MIXED : hits[0].name;
  };
  // { genre, by }: by is 'gamemode', 'name' or null (nothing matched).
  function genre(server) {
    const gm = clean(server.gm), hn = clean(server.hn);
    const fromGm = gm && !SAYS_NOTHING.test(gm) ? genreOf(gm) : null;
    if (fromGm) return { genre: fromGm, by: 'gamemode' };
    const fromName = hn ? genreOf(hn) : null;
    if (fromName && fromName !== 'Default or test script') return { genre: fromName, by: 'name' };
    return { genre: OTHER, by: null };
  }

  // ── languages ──────────────────────────────────────────────────────────────
  // [language, the words and codes that mean it]. The language text is split
  // into words; each word is looked up here. Two or more languages found: the
  // server is "Multilingual" (and counted under each in the per-language view).
  const LANGS = [
    ['English', 'en eng english ingles inglés anglais uk us usa gb'],
    ['Russian', 'ru rus russian russia русский рус россия ру'],
    ['Spanish', 'es esp español espanol espanhol spanish castellano latino latam latinoamerica latinoamérica espaã mx mexico arg argentina chile colombia peru venezuela'],
    ['Portuguese', 'pt ptbr br bra brasil brazil brasileiro portugues português portuguese portugal'],
    ['Romanian', 'ro rom romana română romanian romania'],
    ['Turkish', 'tr turk türk turkce türkçe turkish turkiye türkiye turkey'],
    ['Indonesian', 'id indo indonesia indonesian ina bahasaindonesia'],
    ['Malay', 'ms malay melayu malaysia bahasamelayu'],
    ['Vietnamese', 'vn vi vie viet vietnam vietnamese vietnamse tiengviet việt'],
    ['German', 'de ger german deutsch germany deutschland'],
    ['French', 'fr fra french francais français france'],
    ['Italian', 'ita italian italiano italia'],
    ['Polish', 'pl pol polish polski polska'],
    ['Arabic', 'ar arab arabic arabe عربي العربية dz algeria maroc morocco egypt tunisia'],
    ['Serbo-Croatian', 'sr srb serbian srpski hr hrv cro croatian hrvatski ba bih bosnian bosanski mne montenegro balkan balkans balkanski exyu yu yugoslavia bhs'],
    ['Bulgarian', 'bg bul bulgarian български bulgaria'],
    ['Lithuanian', 'lt ltu lithuanian lietuvių lietuviu lietuviø lietuva'],
    ['Latvian', 'lv lat latvian latviešu latviesu'],
    ['Hungarian', 'hu hun hungarian magyar'],
    ['Czech and Slovak', 'cz cs cze czech česky cesky čeština cestina sk svk slovak slovensky'],
    ['Ukrainian', 'ua ukr ukrainian ukraine українська'],
    ['Georgian', 'ge geo georgian ქართული'],
    ['Persian', 'fa ir iran persian farsi فارسی'],
    ['Hindi and Urdu', 'hi hindi india indian ur urdu pk pakistan'],
    ['Malayalam', 'malayalam kerala'],
    ['Tamil', 'tamil'],
    ['Bengali', 'bd bangla bengali bangladesh'],
    ['Filipino', 'ph phl filipino tagalog pinoy philippines'],
    ['Thai', 'thai thailand ไทย'],
    ['Chinese', 'cn zh zhcn chinese china 中文 简体中文 繁體中文 tw'],
    ['Korean', 'kr ko korean 한국어'],
    ['Japanese', 'jp ja japanese 日本語'],
    ['Dutch', 'nl dutch nederlands'],
    ['Greek', 'gr greek ελληνικά'],
    ['Albanian', 'sq albanian shqip'],
    ['Macedonian', 'mk macedonian македонски'],
    ['Azerbaijani', 'az aze azerbaijani azərbaycan'],
    ['Kazakh', 'kz kazakh қазақша'],
    ['Kurdish', 'ku kurd kurdish kurdî'],
    ['Hebrew', 'heb hebrew עברית israel'],
    ['Swedish', 'sv swedish svenska'],
    ['Estonian', 'ee est estonian eesti'],
  ];
  const WORD_LANG = new Map();
  LANGS.forEach(([name, words]) => words.split(' ').forEach((w) => { if (!WORD_LANG.has(w)) WORD_LANG.set(w, name); }));
  // { label, list, raw }: label is one language, "Multilingual", "Not stated"
  // or "Unrecognised"; list is every language found.
  function language(server) {
    const raw = clean(server.la);
    if (!raw || /^[-–—_.?]+$/.test(raw) || /^(unknown|none|n\/a)$/i.test(raw)) return { label: 'Not stated', list: [], raw };
    const text = raw.toLowerCase().replace(/bahasa\s+(indonesia|melayu)/g, 'bahasa$1').replace(/pt\s*[-/]\s*br/g, 'ptbr').replace(/ex\s*-?\s*yu/g, 'exyu').replace(/ti[eế]ng\s+vi[eệ]t/g, 'tiengviet');
    if (/multi\s*-?\s*lang|international|\bglobal\b|all languages|\bworld\b/.test(text)) return { label: 'Multilingual', list: [], raw };
    const found = [];
    for (const w of text.split(/[^\p{L}]+/u)) { const l = WORD_LANG.get(w); if (l && !found.includes(l)) found.push(l); }
    if (!found.length) return { label: 'Unrecognised', list: [], raw };
    return { label: found.length > 1 ? 'Multilingual' : found[0], list: found, raw };
  }

  const api = { genre, language, clean, MIXED, OTHER,
    GENRES: [...GENRES.map(([name, what]) => ({ name, what })), { name: MIXED, what: 'Three or more kinds in one server' }, { name: OTHER, what: 'No rule matched the gamemode text or the name' }], LANGS: LANGS.map(([name]) => name) };
  if (typeof window !== 'undefined') window.MAClassify = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
