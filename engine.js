/* Логика банка вопросов и правил игры.
 * Порт questions.py из Kivy-версии: проверка ответа, выбор варианта клетки
 * по сложности и истории, начисление очков, достижения.
 */
(function () {
  "use strict";

  const BLITZ_SEP = "||";
  const BLITZ_PARTS = 3;
  const DEFAULT_DIFFICULTY = "medium";

  const DIFFICULTIES = ["easy", "medium", "hard", "expert"];
  const DIFFICULTY_LABELS = {
    easy: "Лёгкий", medium: "Средний", hard: "Сложный", expert: "Эксперт",
  };
  const DIFFICULTY_BY_VALUE = { 100: "easy", 200: "medium", 300: "hard", 400: "hard", 500: "expert" };
  const DIFFICULTY_MODES = {
    classic: ["easy", "medium", "hard", "expert"],
    hard: ["hard", "expert", "medium", "easy"],
    expert: ["expert", "hard", "medium", "easy"],
  };
  const DIFFICULTY_MODE_LABELS = { classic: "Классика", hard: "Сложный", expert: "Эксперт" };

  const MODIFIER_LABELS = {
    "": "Обычный вопрос",
    cat: "Кот в мешке",
    auction: "Аукцион",
    double: "Двойные очки (x2)",
    blitz: "Блиц (3 вопроса, 30 сек)",
    safe: "Без риска",
  };

  // ------------------------------------------------------------ проверка ответа
  const ANSWER_STOPWORDS = new Set(["и", "в", "во", "на", "с", "со", "а", "но", "или", "же",
    "ли", "бы", "что", "как", "это", "из", "от", "до", "по",
    "за", "для", "при", "о", "об", "у", "к"]);
  const ANSWER_NEGATIONS = new Set(["не", "ни", "нет", "без"]);

  function normalize(text) {
    text = String(text).toLowerCase().replace(/ё/g, "е");
    text = text.replace(/[^a-zа-я0-9]+/g, " ");
    return text.trim().split(/\s+/).filter(Boolean).join(" ");
  }

  function checkAnswer(user, correct) {
    const u = normalize(user);
    if (!u) return false;
    const userDigits = u.match(/\d+/g) || [];
    const userWords = u.split(" ");
    for (const raw of String(correct).split("|")) {
      const c = normalize(raw);
      if (!c) continue;
      if (/^\d+$/.test(c)) {
        if (userDigits.includes(c)) return true;
        continue;
      }
      const cWords = c.split(" ");
      if (cWords.length === 1) {
        if (c.length <= 3) {
          if (userWords.includes(c)) return true;
          continue;
        }
        if (u.includes(c)) return true;
        if (u.length >= 3 && c.includes(u)) return true;
        continue;
      }
      if (u.includes(c) || cWords.every((w) => userWords.includes(w))) return true;
      if (!cWords.some((w) => ANSWER_NEGATIONS.has(w))) {
        for (const w of cWords) {
          if (w.length >= 3 && !ANSWER_STOPWORDS.has(w) && userWords.includes(w)) return true;
        }
      }
    }
    return false;
  }

  function splitBlitz(text) {
    return String(text).split(BLITZ_SEP).map((part) => part.trim());
  }

  // ------------------------------------------------------------ модель клетки
  // Клетка: { question, answer, modifier, difficulty, groups, correct, images, extras }
  // groups - массив групп вариантов ответа, correct - номера верных,
  // images - пути картинок (для блица до трёх), extras - доп. варианты.

  function normalizeGroups(options, modifier) {
    if (!options || !Array.isArray(options) || options.length === 0) return [];
    if (modifier === "blitz") {
      if (!options.every((g) => Array.isArray(g))) return [];
      return options.map((g) => g.map(String));
    }
    if (options.length === 1 && Array.isArray(options[0])) return [options[0].map(String)];
    if (options.some((o) => Array.isArray(o))) return [];
    return [options.map(String)];
  }

  function normalizeCorrect(correct, groups, modifier) {
    if (!groups.length) return [];
    const toNum = (x) => {
      const n = Number(x);
      return Number.isInteger(n) ? n : 0;
    };
    if (modifier === "blitz") {
      if (!Array.isArray(correct)) return [];
      return correct.map(toNum);
    }
    if (Array.isArray(correct)) return correct.map(toNum);
    if (correct === null || correct === undefined) return [];
    return [toNum(correct)];
  }

  function normalizeImages(image, modifier) {
    if (image === null || image === undefined) return [];
    if (Array.isArray(image)) return image.map((x) => String(x || ""));
    const value = String(image).trim();
    if (!value) return [];
    if (modifier === "blitz") return [value, value, value];
    return [value];
  }

  function variantFrom(obj, modifier, value, defaultDifficulty) {
    const groups = normalizeGroups(obj.options, modifier);
    return {
      question: String(obj.question || ""),
      answer: String(obj.answer || ""),
      groups,
      correct: normalizeCorrect(obj.correct, groups, modifier),
      difficulty: obj.difficulty || DIFFICULTY_BY_VALUE[value] || defaultDifficulty || DEFAULT_DIFFICULTY,
      images: normalizeImages(obj.image, modifier),
    };
  }

  function unpackCell(item, value) {
    const modifier = String(item.modifier || "");
    const primary = variantFrom(item, modifier, value);
    const extras = Array.isArray(item.variants)
      ? item.variants
        .filter((v) => v && typeof v === "object")
        .map((v) => variantFrom(v, modifier, value, primary.difficulty))
      : [];
    return {
      question: primary.question,
      answer: primary.answer,
      modifier,
      difficulty: primary.difficulty,
      groups: primary.groups,
      correct: primary.correct,
      images: primary.images,
      extras,
    };
  }

  function cellVariants(cell) {
    return [{
      question: cell.question, answer: cell.answer, groups: cell.groups,
      correct: cell.correct, difficulty: cell.difficulty, images: cell.images,
    }].concat(cell.extras || []);
  }

  function variantId(theme, value, index) {
    return theme + "|" + value + "|" + index;
  }

  function variantCell(cell, index) {
    const variants = cellVariants(cell);
    const v = variants[index];
    if (!v) throw new RangeError("variant index " + index);
    return Object.assign({}, cell, {
      question: v.question, answer: v.answer, groups: v.groups,
      correct: v.correct, difficulty: v.difficulty, images: v.images, extras: [],
    });
  }

  function selectCellVariant(cell, difficultyMode, used, theme, value) {
    const order = DIFFICULTY_MODES[difficultyMode] || DIFFICULTY_MODES.hard;
    const variants = cellVariants(cell);
    used = used || {};
    const rank = (index) => {
      const vdiff = variants[index].difficulty;
      let priority = order.indexOf(vdiff);
      if (priority < 0) priority = order.length;
      const vid = variantId(theme, value, index);
      const last = Object.prototype.hasOwnProperty.call(used, vid) ? Number(used[vid]) : -1;
      if (last < 0) return [0, priority, index, 0];
      return [1, last, priority, index];
    };
    let best = 0;
    let bestRank = rank(0);
    for (let i = 1; i < variants.length; i += 1) {
      const r = rank(i);
      for (let k = 0; k < r.length; k += 1) {
        if (r[k] !== bestRank[k]) {
          if (r[k] < bestRank[k]) { best = i; bestRank = r; }
          break;
        }
      }
    }
    return { cell: variantCell(cell, best), index: best, id: variantId(theme, value, best) };
  }

  // ------------------------------------------------------------ очки и статистика
  function scoreDelta(stake, modifier, correct) {
    if (correct) return stake * (modifier === "double" ? 2 : 1);
    if (modifier === "safe") return 0;
    return -stake * (modifier === "double" ? 2 : 1);
  }

  function newStats() {
    return {
      asked: 0, correct: 0, wrong: 0, skipped: 0, timeout: 0,
      streak: 0, max_streak: 0, blitz_full: 0, cat_correct: 0,
      auction_correct: 0, final_won: false, fast: 0,
    };
  }

  function ensureStats(stats) {
    const result = newStats();
    if (stats && typeof stats === "object") {
      for (const key of Object.keys(result)) {
        if (key in stats) result[key] = stats[key];
      }
    }
    return result;
  }

  // ------------------------------------------------------------ достижения
  const ACHIEVEMENTS = [
    ["first_game", "Первая партия", "Завершить первую игру",
      (games) => games.length >= 1],
    ["winner", "Победитель", "Выиграть партию",
      (games, last) => Boolean(last) && Boolean(last.winner && last.winner.length)],
    ["rich", "Богач", "Набрать 3000 очков за одну партию",
      (games, last) => Boolean(last) && Number(last.best_score || 0) >= 3000],
    ["five_games", "Ветеран", "Сыграть 5 партий",
      (games) => games.length >= 5],
    ["expert_win", "Эксперт", "Победить в режиме «Эксперт»",
      (games, last) => Boolean(last) && Boolean(last.winner && last.winner.length) && last.mode === "expert"],
    ["blitz_master", "Молниеносный", "Взять все 3 вопроса блица",
      (games, last) => Number(ensureStats(last && last.stats).blitz_full || 0) >= 1],
    ["cat_expert", "Кот в мешке", "Верно ответить на кота в мешке",
      (games, last) => Number(ensureStats(last && last.stats).cat_correct || 0) >= 1],
    ["auctioneer", "Аукционист", "Выиграть аукцион и верно ответить",
      (games, last) => Number(ensureStats(last && last.stats).auction_correct || 0) >= 1],
    ["all_in", "Ва-банк", "Выиграть финальный раунд",
      (games, last) => Boolean(ensureStats(last && last.stats).final_won)],
    ["streak5", "Серия из пяти", "Дать 5 верных ответов подряд",
      (games, last) => Number(ensureStats(last && last.stats).max_streak || 0) >= 5],
    ["flawless", "Без единой ошибки", "Завершить партию без неверных ответов и пропусков (от 5 вопросов)",
      (games, last) => {
        const st = ensureStats(last && last.stats);
        return Number(st.asked || 0) >= 5 && Number(st.wrong || 0) === 0
          && Number(st.skipped || 0) === 0 && Number(st.timeout || 0) === 0;
      }],
    ["speed", "Скорострел", "Ответить верно быстрее чем за 3 секунды",
      (games, last) => Number(ensureStats(last && last.stats).fast || 0) >= 1],
    ["erudite", "Эрудит", "Дать 100 верных ответов за всё время",
      (games) => games.reduce((sum, g) =>
        sum + Number(ensureStats(g && g.stats).correct || 0), 0) >= 100],
  ];

  function checkAchievements(data) {
    const games = (data && data.games) || [];
    const last = games.length ? games[games.length - 1] : null;
    const unlocked = Array.isArray(data.achievements) ? data.achievements.slice() : [];
    const fresh = [];
    for (const [aid, title, desc, rule] of ACHIEVEMENTS) {
      if (unlocked.includes(aid)) continue;
      let reached = false;
      try { reached = Boolean(rule(games, last)); } catch (e) { reached = false; }
      if (reached) {
        unlocked.push(aid);
        fresh.push({ id: aid, title, desc });
      }
    }
    data.achievements = unlocked;
    return fresh;
  }

  function achievementInfo(id) {
    const found = ACHIEVEMENTS.find((a) => a[0] === id);
    return found ? { id: found[0], title: found[1], desc: found[2] } : { id, title: id, desc: "" };
  }

  const Engine = {
    BLITZ_SEP, BLITZ_PARTS, DEFAULT_DIFFICULTY,
    DIFFICULTIES, DIFFICULTY_LABELS, DIFFICULTY_BY_VALUE, DIFFICULTY_MODES,
    DIFFICULTY_MODE_LABELS, MODIFIER_LABELS,
    normalize, checkAnswer, splitBlitz,
    unpackCell, cellVariants, variantCell, variantId, selectCellVariant,
    scoreDelta, newStats, ensureStats,
    ACHIEVEMENTS, checkAchievements, achievementInfo,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = Engine;
  else globalThis.SvoyakEngine = Engine;
})();
