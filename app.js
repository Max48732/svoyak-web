/* Интерфейс и ход игры веб-версии «Своей игры».
 * Порт GameScreen/SetupScreen из main.py на HTML + JS.
 */
(function () {
  "use strict";

  const E = globalThis.SvoyakEngine;
  const App = { board: globalThis.SVOYAK_BANK || {} };

  const TIMER_VALUES = [15, 30, 45, 60];
  const RANDOM_SET_VALUES = [6, 8, 10];
  const MAX_PLAYERS = 8;
  const HANDOFF_SECONDS = 5;
  const AUTO_NEXT_SECONDS = 3;
  const BLITZ_SECONDS = 30;

  const MOD_SHORT = { cat: "КОТ", auction: "АУК", double: "x2", blitz: "БЛИЦ", safe: "0?" };
  const MOD_TITLES = {
    cat: "КОТ В МЕШКЕ", auction: "АУКЦИОН", double: "ДВОЙНЫЕ ОЧКИ",
    blitz: "БЛИЦ", safe: "БЕЗ РИСКА",
  };

  // ---------------------------------------------------------------- утилиты
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === "class") el.className = value;
        else if (key === "text") el.textContent = value;
        else if (key === "html") el.innerHTML = value;
        else if (key === "value") el.value = value;
        else if (key.startsWith("on") && typeof value === "function") {
          el.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (value === true) el.setAttribute(key, "");
        else el.setAttribute(key, value);
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return el;
  }

  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  function sample(list, count) {
    const copy = list.slice();
    shuffle(copy);
    return copy.slice(0, count);
  }

  function nowStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function assetUrl(rel) {
    return String(rel || "").replace(/\\/g, "/");
  }

  // ---------------------------------------------------------------- звуки
  const Sounds = {
    enabled: true,
    ctx: null,
    tones: {
      tick: [[880, 0.04]],
      correct: [[660, 0.09], [880, 0.12]],
      wrong: [[220, 0.2]],
      timeout: [[180, 0.28]],
      cat: [[500, 0.06], [700, 0.06], [900, 0.09]],
      auction: [[400, 0.09], [600, 0.09]],
      blitz: [[700, 0.06], [900, 0.06]],
    },
    play(name) {
      if (!this.enabled) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = this.ctx || new AC();
        const ctx = this.ctx;
        if (ctx.state === "suspended") ctx.resume();
        let at = ctx.currentTime;
        for (const [freq, dur] of this.tones[name] || []) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "triangle";
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.07, at);
          gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
          osc.connect(gain).connect(ctx.destination);
          osc.start(at);
          osc.stop(at + dur);
          at += dur;
        }
      } catch (err) { /* звук не обязателен */ }
    },
  };

  // ---------------------------------------------------------------- модальные окна
  const Modal = {
    root: null,
    stack: [],
    events: [],
    init(root) { this.root = root; },
    later(fn, ms) {
      const id = setTimeout(fn, ms);
      this.events.push(id);
      return id;
    },
    every(fn, ms) {
      const id = setInterval(fn, ms);
      this.events.push(id);
      return id;
    },
    stopTimers() {
      for (const id of this.events) {
        clearTimeout(id);
        clearInterval(id);
      }
      this.events = [];
    },
    open(title, content, opts) {
      opts = opts || {};
      const head = h("div", { class: "modal-head" },
        h("h2", { class: "modal-title", text: title }));
      if (opts.closable) {
        head.append(h("button", { class: "modal-close", onclick: () => this.close(), "aria-label": "Закрыть" }, "×"));
      }
      const card = h("div", { class: "modal-card" }, head, content);
      const overlay = h("div", { class: "modal-overlay" }, card);
      overlay.addEventListener("click", (ev) => {
        if (ev.target === overlay && opts.dismissable) this.close();
      });
      this.root.append(overlay);
      this.stack.push(overlay);
      return overlay;
    },
    close() {
      const layer = this.stack.pop();
      if (layer) layer.remove();
    },
    closeAll() {
      this.stopTimers();
      while (this.stack.length) this.stack.pop().remove();
    },
  };

  // ---------------------------------------------------------------- состояние игрока
  const State = {
    KEY: "svoyak.state.v1",
    SAVE_KEY: "svoyak.save.v1",
    data: { version: 1, history: {}, seq: 0, games: [], achievements: [] },

    load() {
      try {
        const raw = localStorage.getItem(this.KEY);
        if (!raw) return;
        const d = JSON.parse(raw);
        if (!d || typeof d !== "object") return;
        this.data = {
          version: 1,
          history: d.history && typeof d.history === "object" ? d.history : {},
          seq: Number(d.seq) || 0,
          games: Array.isArray(d.games) ? d.games.filter((g) => g && typeof g === "object") : [],
          achievements: Array.isArray(d.achievements) ? d.achievements.map(String) : [],
        };
      } catch (err) { /* приватный режим и т.п. */ }
    },

    persist() {
      try { localStorage.setItem(this.KEY, JSON.stringify(this.data)); } catch (err) { /* ignore */ }
    },

    get history() { return this.data.history; },

    markUsed(vid) {
      this.data.seq += 1;
      this.data.history[vid] = this.data.seq;
      const entries = Object.entries(this.data.history);
      if (entries.length > 2000) {
        entries.sort((a, b) => a[1] - b[1]);
        for (const [key] of entries.slice(0, entries.length - 2000)) delete this.data.history[key];
      }
      this.persist();
    },

    addGame(record) {
      this.data.games.push(record);
      if (this.data.games.length > 100) this.data.games = this.data.games.slice(-100);
      const fresh = E.checkAchievements(this.data);
      this.persist();
      return fresh;
    },

    unlocked() { return new Set(this.data.achievements || []); },

    summary() {
      const games = this.data.games || [];
      let best = 0;
      let correct = 0;
      for (const rec of games) {
        best = Math.max(best, Number(rec.best_score) || 0);
        correct += Number(E.ensureStats(rec.stats).correct) || 0;
      }
      const bestGames = games.slice(-5)
        .sort((a, b) => (Number(b.best_score) || 0) - (Number(a.best_score) || 0))
        .slice(0, 5);
      return { games: games.length, best, correct, bestGames };
    },

    saveGame(data) {
      try { localStorage.setItem(this.SAVE_KEY, JSON.stringify(data)); } catch (err) { /* ignore */ }
    },
    loadSave() {
      try {
        const raw = localStorage.getItem(this.SAVE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (err) { return null; }
    },
    clearSave() {
      try { localStorage.removeItem(this.SAVE_KEY); } catch (err) { /* ignore */ }
    },
    hasSave() { return Boolean(this.loadSave()); },
  };

  // ---------------------------------------------------------------- игровое поле
  class Game {
    constructor(opts) {
      this.names = opts.names.slice();
      this.themes = opts.themes.slice();
      this.seconds = opts.seconds || 30;
      this.roundTable = Boolean(opts.roundTable);
      this.noHost = Boolean(opts.noHost);
      this.difficulty = E.DIFFICULTY_MODES[opts.difficulty] ? opts.difficulty : "hard";
      this.finalRound = Boolean(opts.finalRound);
      this.scores = {};
      for (const name of this.names) this.scores[name] = 0;
      this.used = new Set();
      this.turn = 0;
      this.boardData = {};
      this.selectedIdx = {};
      this.variantIds = {};
      for (const theme of this.themes) {
        const cells = App.board[theme] || {};
        for (const key of Object.keys(cells)) {
          const value = Number(key);
          const cell = E.unpackCell(cells[key], value);
          const res = E.selectCellVariant(cell, this.difficulty, State.history, theme, value);
          (this.boardData[theme] = this.boardData[theme] || {})[value] = res.cell;
          this.selectedIdx[`${theme}|${value}`] = res.index;
          this.variantIds[`${theme}|${value}`] = res.id;
        }
      }
      this.mods = {};
      const plain = [];
      for (const theme of this.themes) {
        for (const value of Object.keys(this.boardData[theme]).map(Number)) {
          const key = `${theme}|${value}`;
          const mod = this.boardData[theme][value].modifier || "";
          this.mods[key] = mod;
          if (!mod) plain.push([theme, value]);
        }
      }
      shuffle(plain);
      const cats = Math.max(0, Math.min(opts.cats || 0, plain.length));
      for (let i = 0; i < cats; i += 1) {
        const [theme, value] = plain[i];
        this.mods[`${theme}|${value}`] = "cat";
      }
      this.active = null;
      this.finished = false;
      this.finalDone = false;
      this.finalActive = false;
      this.finalStakes = {};
      this.finalOrder = [];
      this.finalResults = [];
      this.finalIndex = 0;
      this.finalCell = null;
      this.finalTheme = "";
      this.finalValue = 0;
      this.stats = E.newStats();
      this._fast = false;
      this.cellEls = {};
      this.gameEvents = [];
    }

    static resume(data) {
      const board = App.board;
      const themes = (data.themes || []).filter((t) => board[t]);
      const game = new Game({
        names: (data.names || []).map(String),
        themes,
        seconds: Number(data.seconds) || 30,
        cats: 0,
        roundTable: Boolean(data.roundTable),
        noHost: Boolean(data.noHost),
        difficulty: data.difficulty,
        finalRound: Boolean(data.finalRound),
      });
      game.scores = {};
      for (const name of game.names) game.scores[name] = Number((data.scores || {})[name] || 0);
      game.used = new Set((data.used || []).map((pair) => `${pair[0]}|${pair[1]}`));
      game.turn = Number(data.turn) || 0;

      const selected = new Map((data.selected || []).map((item) => [`${item[0]}|${item[1]}`, Number(item[2])]));
      game.boardData = {};
      game.selectedIdx = {};
      game.variantIds = {};
      for (const theme of game.themes) {
        for (const key of Object.keys(board[theme] || {})) {
          const value = Number(key);
          const cell = E.unpackCell(board[theme][key], value);
          let res;
          const idx = selected.get(`${theme}|${value}`);
          try {
            if (idx === undefined) throw new RangeError("no index");
            res = { cell: E.variantCell(cell, idx), index: idx, id: E.variantId(theme, value, idx) };
          } catch (err) {
            res = E.selectCellVariant(cell, game.difficulty, State.history, theme, value);
          }
          (game.boardData[theme] = game.boardData[theme] || {})[value] = res.cell;
          game.selectedIdx[`${theme}|${value}`] = res.index;
          game.variantIds[`${theme}|${value}`] = res.id;
        }
      }
      const savedMods = new Map((data.mods || []).map((item) => [`${item[0]}|${item[1]}`, String(item[2])]));
      game.mods = {};
      for (const theme of game.themes) {
        for (const value of Object.keys(game.boardData[theme]).map(Number)) {
          const key = `${theme}|${value}`;
          game.mods[key] = savedMods.has(key)
            ? savedMods.get(key)
            : (game.boardData[theme][value].modifier || "");
        }
      }
      game.stats = E.ensureStats(data.stats);
      game.finalDone = Boolean(data.finalDone);
      return game;
    }

    start() {
      document.getElementById("setup-screen").classList.add("hidden");
      document.getElementById("game-screen").classList.remove("hidden");
      this.renderGame();
      this.save();
      const total = this.totalCells();
      if (this.names.length && this.used.size >= total) {
        if (this.finalRound && !this.finalDone) this.startFinal();
        else this.showResults();
      }
    }

    save() {
      if (this.finished || !this.names.length || this.finalActive) return;
      const splitKey = (key) => {
        const i = key.lastIndexOf("|");
        return [key.slice(0, i), Number(key.slice(i + 1))];
      };
      const data = {
        version: 1,
        names: this.names.slice(),
        themes: this.themes.slice(),
        seconds: this.seconds,
        roundTable: this.roundTable,
        noHost: this.noHost,
        difficulty: this.difficulty,
        finalRound: this.finalRound,
        scores: Object.assign({}, this.scores),
        used: [...this.used].map(splitKey),
        turn: this.turn,
        mods: Object.entries(this.mods).map(([key, mod]) => splitKey(key).concat([mod])),
        selected: Object.entries(this.selectedIdx).map(([key, idx]) => splitKey(key).concat([idx])),
        stats: Object.assign({}, this.stats),
        finalDone: this.finalDone,
      };
      State.saveGame(data);
    }

    currentPlayer() {
      return this.names[this.turn % this.names.length];
    }

    rotatedNames() {
      const start = this.turn % this.names.length;
      return this.names.slice(start).concat(this.names.slice(0, start));
    }

    maxCellValue() {
      let max = 100;
      for (const theme of Object.keys(this.boardData)) {
        for (const value of Object.keys(this.boardData[theme])) max = Math.max(max, Number(value));
      }
      return max;
    }

    totalCells() {
      return Object.values(this.boardData).reduce((sum, cells) => sum + Object.keys(cells).length, 0);
    }

    later(fn, ms) {
      const id = setTimeout(() => {
        this.gameEvents = this.gameEvents.filter((x) => x !== id);
        fn();
      }, ms);
      this.gameEvents.push(id);
      return id;
    }

    stopGameEvents() {
      for (const id of this.gameEvents) clearTimeout(id);
      this.gameEvents = [];
    }

    show(title, content, opts) {
      this.stopGameEvents();
      Modal.closeAll();
      Modal.stopTimers();
      return Modal.open(title, content, opts);
    }

    // ------------------------------------------------------------ отрисовка табло
    renderGame() {
      this.renderScores();
      this.renderTurn();
      this.renderBoard();
    }

    renderScores() {
      const box = document.getElementById("scores");
      box.innerHTML = "";
      const active = this.currentPlayer();
      for (const name of this.names) {
        box.append(h("div", { class: "score-chip" + (name === active ? " active" : "") },
          h("span", { class: "score-name", text: name }),
          h("span", { class: "score-value", text: String(this.scores[name]) })));
      }
    }

    renderTurn() {
      const el = document.getElementById("turn-label");
      let line = `Выбирает: ${this.currentPlayer()}`;
      if (this.roundTable) line += "  (отвечают все)";
      line += "  ·  " + (E.DIFFICULTY_MODE_LABELS[this.difficulty] || "");
      el.textContent = line;
    }

    renderBoard() {
      const root = document.getElementById("board");
      root.innerHTML = "";
      this.cellEls = {};
      const values = [...new Set(Object.values(this.boardData)
        .flatMap((cells) => Object.keys(cells).map(Number)))].sort((a, b) => a - b);
      for (const theme of this.themes) {
        const row = h("div", { class: "board-row" }, h("div", { class: "theme-head", text: theme }));
        const cells = h("div", { class: "cells" });
        for (const value of values) {
          const key = `${theme}|${value}`;
          const has = this.boardData[theme] && this.boardData[theme][value] !== undefined;
          const used = this.used.has(key);
          const mod = this.mods[key] || "";
          const btn = h("button", {
            class: "cell-btn" + ((used || !has) ? " disabled" : "") + (mod && !used && has ? ` mod-${mod}` : ""),
            disabled: used || !has,
          });
          if (mod && !used && has) {
            btn.append(h("span", { class: "cell-value", text: String(value) }),
              h("span", { class: "cell-mod", text: MOD_SHORT[mod] || mod }));
          } else {
            btn.textContent = String(value);
          }
          if (!used && has) btn.addEventListener("click", () => this.select(theme, value));
          this.cellEls[key] = btn;
          cells.append(btn);
        }
        row.append(cells);
        root.append(row);
      }
    }

    // ------------------------------------------------------------ выбор клетки
    select(theme, value) {
      const key = `${theme}|${value}`;
      if (this.used.has(key) || this.active) return;
      this.active = key;
      const el = this.cellEls[key];
      if (el) el.classList.add("picked");
      this.later(() => this.askQuestion(theme, value), 600);
    }

    askQuestion(theme, value) {
      const mod = this.mods[`${theme}|${value}`] || "";
      if (mod === "cat") return this.catInBag(theme, value);
      if (mod === "auction") return this.startAuction(theme, value);
      const players = this.roundTable ? this.rotatedNames() : [this.currentPlayer()];
      return this.runQuestion(theme, value, players, { mod });
    }

    // ------------------------------------------------------------ кот в мешке
    catInBag(theme, value) {
      Sounds.play("cat");
      const chooser = this.currentPlayer();
      let others = this.names.filter((n) => n !== chooser);
      if (!others.length) others = [chooser];
      const top = this.maxCellValue() * 2;
      const who = h("select", { class: "select" }, ...others.map((n) => h("option", { value: n }, n)));
      const price = h("input", { class: "input", type: "number", inputmode: "numeric", value: String(value), min: "1", max: String(top) });
      const step = (delta) => {
        const current = /^\d+$/.test(price.value) ? parseInt(price.value, 10) : value;
        price.value = String(Math.max(1, Math.min(top, current + delta)));
      };
      const error = h("div", { class: "hint error" });
      const go = () => {
        if (!/^\d+$/.test(price.value) || Number(price.value) < 1 || Number(price.value) > top) {
          error.textContent = `Введите цену от 1 до ${top}`;
          return;
        }
        this.runQuestion(theme, value, [who.value], { stake: Number(price.value), mod: "cat" });
      };
      const content = h("div", { class: "q-box" },
        h("div", { class: "q-text big", text: "КОТ В МЕШКЕ!" }),
        h("div", { class: "q-text", text: `${chooser} отдаёт вопрос другому игроку.\nТема: ${theme}` }),
        who,
        h("div", { class: "hint", text: `Цену называет ведущий или игрок (1-${top}):` }),
        h("div", { class: "row" },
          h("button", { class: "btn grey", onclick: () => step(-100) }, "-100"),
          price,
          h("button", { class: "btn grey", onclick: () => step(100) }, "+100")),
        error,
        h("button", { class: "btn green", onclick: go }, "Показать вопрос"));
      this.show("Сюрприз", content);
    }

    // ------------------------------------------------------------ аукцион
    startAuction(theme, value) {
      const chooser = this.currentPlayer();
      if (this.names.length === 1) {
        this.runQuestion(theme, value, this.names.slice(), { stake: value, mod: "auction" });
        return;
      }
      Sounds.play("auction");
      const top = this.maxCellValue() * 2;
      const order = this.rotatedNames();
      const active = order.slice();
      let idx = 0;
      let leader = null;
      let high = value;
      const step = 100;

      const advanceIdx = () => {
        for (let i = 0; i < order.length; i += 1) {
          idx = (idx + 1) % order.length;
          if (active.includes(order[idx])) return true;
        }
        return false;
      };
      const finish = (winner, bid) => {
        this.runQuestion(theme, value, [winner], { stake: bid, mod: "auction" });
      };

      const showTurn = () => {
        if (leader !== null && (active.length === 1 || high >= top)) {
          if (active.includes(leader)) return finish(leader, high);
        }
        if (!active.length) return finish(chooser, value);
        const player = order[idx];
        if (!active.includes(player)) {
          if (!advanceIdx()) return finish(chooser, value);
          return showTurn();
        }
        if (leader === player) {
          if (active.length === 1 || !advanceIdx()) return finish(player, high);
          return showTurn();
        }
        const floor = leader ? high + step : value;
        if (floor > top) return leader ? finish(leader, high) : finish(chooser, value);

        const bidIn = h("input", { class: "input", type: "number", inputmode: "numeric", value: String(floor), min: String(floor), max: String(top) });
        const error = h("div", { class: "hint error" });
        const adjust = (delta) => {
          const cur = /^\d+$/.test(bidIn.value) ? parseInt(bidIn.value, 10) : floor;
          bidIn.value = String(Math.max(floor, Math.min(top, cur + delta)));
        };
        const place = () => {
          if (!/^\d+$/.test(bidIn.value)) {
            error.textContent = "Введите целое число.";
            return;
          }
          const bid = Number(bidIn.value);
          if (bid < floor || bid > top) {
            error.textContent = `Ставка от ${floor} до ${top}.`;
            return;
          }
          leader = player;
          high = bid;
          if (bid >= top) return finish(player, bid);
          advanceIdx();
          return showTurn();
        };
        const passTurn = () => {
          const pos = active.indexOf(player);
          if (pos >= 0) active.splice(pos, 1);
          if (!active.length) return finish(chooser, value);
          if (leader !== null && active.length === 1 && active.includes(leader)) return finish(leader, high);
          advanceIdx();
          return showTurn();
        };

        const info = [`Тема: ${theme}`, `Номинал: ${value}`];
        if (leader) info.push(`Лидер: ${leader} — ставка ${high}`);
        else info.push("Торги ещё не начались");
        const content = h("div", { class: "q-box" },
          h("div", { class: "q-text big", text: "АУКЦИОН!" }),
          h("div", { class: "q-text", text: info.join("\n") }),
          h("div", { class: "q-head", text: `Ход: ${player}` }),
          h("div", { class: "hint", text: `Ваша ставка (от ${floor} до ${top}):` }),
          h("div", { class: "row" },
            h("button", { class: "btn grey", onclick: () => adjust(-step) }, `-${step}`),
            bidIn,
            h("button", { class: "btn grey", onclick: () => adjust(step) }, `+${step}`)),
          error,
          h("button", { class: "btn green", onclick: place }, "Сделать ставку"),
          h("button", { class: "btn grey", onclick: passTurn }, "Пас"));
        this.show("Аукцион", content);
        return undefined;
      };

      showTurn();
    }

    // ------------------------------------------------------------ вопрос
    optionsGrid(options, correctIdx, onPick) {
      const grid = h("div", { class: "options" });
      options.forEach((text, index) => {
        grid.append(h("button", {
          class: "btn option",
          onclick: () => onPick(text, index === correctIdx),
        }, text));
      });
      return grid;
    }

    imageBlock(rel, height) {
      const wrap = h("div", { class: "q-image-wrap" });
      const img = h("img", { class: "q-image", src: assetUrl(rel), alt: rel });
      img.style.maxHeight = `${height || 160}px`;
      img.addEventListener("error", () => {
        wrap.innerHTML = "";
        wrap.append(h("div", { class: "hint error", text: `Картинка не найдена: ${rel}` }));
      });
      img.addEventListener("click", () => this.zoomImage(rel));
      wrap.append(img);
      return wrap;
    }

    zoomImage(rel) {
      const content = h("div", { class: "q-box" },
        h("img", { class: "zoom-image", src: assetUrl(rel), alt: rel }),
        h("button", { class: "btn grey", onclick: () => Modal.close() }, "Закрыть"));
      Modal.open("Картинка", content, { closable: true });
    }

    runQuestion(theme, value, players, opts) {
      opts = opts || {};
      const stake = opts.stake === undefined ? value : opts.stake;
      const mod = opts.mod || "";
      const final = Boolean(opts.final);
      const cell = opts.cell || this.boardData[theme][value];
      let { question, answer, groups, correct, images } = cell;
      let pairs;
      let questionImage = "";
      if (mod === "blitz") {
        const qs = E.splitBlitz(question);
        const ans = E.splitBlitz(answer);
        pairs = [];
        for (let i = 0; i < Math.min(qs.length, ans.length); i += 1) pairs.push([qs[i], ans[i]]);
        if (groups.length !== pairs.length) { groups = []; correct = []; }
      } else {
        pairs = [[question, answer]];
        if (groups.length !== 1) { groups = []; correct = []; }
        questionImage = images[0] || "";
      }
      const results = [];
      this._fast = false;

      const nextPlayer = () => {
        if (results.length === players.length) {
          this.showVerdict(theme, value, stake, mod, answer, results, final);
        } else if (players.length > 1) {
          this.handoff(players[results.length], ask);
        } else {
          ask();
        }
      };

      const addResult = (player, text, ok, reason) => {
        results.push({ player, text, ok, reason });
        nextPlayer();
      };

      const ask = () => {
        const player = players[results.length];
        if (mod === "blitz") {
          this.askBlitz(player, pairs, theme, stake, addResult, groups, correct, images);
          return;
        }
        const content = h("div", { class: "q-box" });
        let head = `${player}  |  ${theme}  |  за ${stake}`;
        if (final) head += "  |  ФИНАЛ";
        else if (mod) head += "  |  " + (MOD_TITLES[mod] || mod);
        content.append(h("div", { class: "q-head", text: head }));
        const timerLabel = h("div", { class: "timer", text: String(this.seconds) });
        const barFill = h("div", { class: "bar-fill" });
        content.append(timerLabel, h("div", { class: "bar" }, barFill));
        if (questionImage) {
          content.append(h("div", { class: "q-text", text: question }));
          content.append(this.imageBlock(questionImage, 160));
          content.append(h("div", { class: "hint", text: "Нажмите на картинку, чтобы увеличить" }));
        } else {
          content.append(h("div", { class: "q-text", text: question }));
        }

        let done = false;
        const started = performance.now();
        const deadline = started + this.seconds * 1000;
        const submit = (reason, text, ok) => {
          if (done) return;
          done = true;
          Modal.stopTimers();
          if (reason === "timeout") Sounds.play("timeout");
          else if (reason === "answer" && ok && performance.now() - started <= 3000) this._fast = true;
          addResult(player, reason === "answer" ? text : "", reason === "answer" ? Boolean(ok) : false, reason);
        };

        if (groups.length) {
          content.append(this.optionsGrid(groups[0], correct[0], (text, ok) => submit("answer", text, ok)));
          content.append(h("button", { class: "btn grey", onclick: () => submit("skip", "", false) }, "Пропустить"));
        } else {
          const input = h("input", { class: "input", placeholder: "Ваш ответ", autocomplete: "off" });
          const typed = (reason) => {
            reason = reason || "answer";
            if (done) return;
            const text = input.value.trim();
            const ok = reason === "answer" && E.checkAnswer(input.value, answer);
            submit(reason, text, ok);
          };
          input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") typed(); });
          content.append(input, h("div", { class: "row" },
            h("button", { class: "btn green", onclick: () => typed() }, "Ответить"),
            h("button", { class: "btn grey", onclick: () => typed("skip") }, "Пропустить")));
          setTimeout(() => input.focus(), 60);
        }

        this.show(final ? `Финал: отвечает: ${player}` : `Отвечает: ${player}`, content);
        let last = this.seconds;
        Modal.every(() => {
          const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
          if (remaining === last) return;
          last = remaining;
          timerLabel.textContent = String(remaining);
          barFill.style.width = `${(100 * remaining) / this.seconds}%`;
          if (remaining <= 0) {
            submit("timeout", "", false);
          } else if (remaining <= 5) {
            timerLabel.classList.add("danger");
            Sounds.play("tick");
          }
        }, 200);
      };

      nextPlayer();
    }

    // ------------------------------------------------------------ блиц
    askBlitz(player, pairs, theme, stake, report, groups, correct, images) {
      Sounds.play("blitz");
      const content = h("div", { class: "q-box" });
      content.append(h("div", { class: "q-head", text: `${player}  |  ${theme}  |  за ${stake}  |  БЛИЦ` }));
      const timerLabel = h("div", { class: "timer", text: String(BLITZ_SECONDS) });
      const barFill = h("div", { class: "bar-fill" });
      content.append(timerLabel, h("div", { class: "bar" }, barFill));
      const progress = h("div", { class: "hint", text: `Вопрос 1 из ${pairs.length}` });
      const qLabel = h("div", { class: "q-text", text: pairs[0][0] });
      const area = h("div", { class: "blitz-area" });
      content.append(progress, qLabel, area);

      const marks = [];
      let index = 0;
      let done = false;
      let entry = null;

      const finish = () => {
        if (done) return;
        done = true;
        Modal.stopTimers();
        const got = marks.filter(Boolean).length;
        const reason = got === pairs.length ? "blitz_full" : "blitz";
        report(player, `${got} из ${pairs.length}`, got * 2 >= pairs.length, reason);
      };

      const render = (i) => {
        area.innerHTML = "";
        entry = null;
        const img = images[i] || "";
        if (img) area.append(this.imageBlock(img, 92));
        const opts = groups[i] || [];
        if (opts.length) {
          area.append(this.optionsGrid(opts, correct[i], (text, ok) => submitCurrent("answer", text, ok)));
        } else {
          const input = h("input", { class: "input", placeholder: "Ваш ответ", autocomplete: "off" });
          entry = input;
          input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") typed(); });
          area.append(input, h("button", { class: "btn green", onclick: () => typed() }, "Ответить"));
          setTimeout(() => input.focus(), 60);
        }
      };

      const submitCurrent = (reason, text, ok) => {
        reason = reason || "answer";
        if (done || marks.length !== index) return;
        marks.push(reason === "answer" ? Boolean(ok) : false);
        index += 1;
        if (index >= pairs.length) { finish(); return; }
        progress.textContent = `Вопрос ${index + 1} из ${pairs.length}`;
        qLabel.textContent = pairs[index][0];
        render(index);
      };

      const typed = (reason) => {
        reason = reason || "answer";
        if (done || !entry) return;
        const text = entry.value.trim();
        const ok = reason === "answer" && E.checkAnswer(entry.value, pairs[index][1]);
        submitCurrent(reason, text, ok);
      };

      content.append(h("button", { class: "btn grey", onclick: () => submitCurrent("skip") }, "Пропустить"));
      render(0);
      this.show(`Блиц: отвечает ${player}`, content);

      const deadline = performance.now() + BLITZ_SECONDS * 1000;
      let last = BLITZ_SECONDS;
      Modal.every(() => {
        const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
        if (remaining === last) return;
        last = remaining;
        timerLabel.textContent = String(remaining);
        barFill.style.width = `${(100 * remaining) / BLITZ_SECONDS}%`;
        if (remaining <= 0) {
          Sounds.play("timeout");
          while (marks.length < pairs.length) marks.push(false);
          finish();
        } else if (remaining <= 5) {
          timerLabel.classList.add("danger");
          Sounds.play("tick");
        }
      }, 200);
    }

    // ------------------------------------------------------------ передача телефона
    handoff(player, proceed, title, note) {
      title = title || "Круглый стол";
      note = note || "";
      const info = h("div", { class: "hint", text: note });
      let started = false;
      const go = () => {
        if (started) return;
        started = true;
        Modal.stopTimers();
        proceed();
      };
      const content = h("div", { class: "q-box" },
        h("div", { class: "q-text big", text: `Передайте телефон:\n${player}` }),
        info,
        h("button", { class: "btn green big", onclick: go }, "Я готов"));
      this.show(title, content);
      if (this.noHost) {
        let left = HANDOFF_SECONDS;
        const paint = (n) => {
          info.textContent = (note ? `${note}\n` : "") + `Вопрос через ${n}...`;
        };
        paint(left);
        Modal.every(() => {
          left -= 1;
          if (left <= 0) go();
          else paint(left);
        }, 1000);
      }
    }

    // ------------------------------------------------------------ итог вопроса
    showVerdict(theme, value, stake, mod, answer, results, final) {
      const anyCorrect = results.some((r) => r.ok);
      const lastReason = results.length ? results[results.length - 1].reason : "";
      if (lastReason !== "timeout" || anyCorrect) Sounds.play(anyCorrect ? "correct" : "wrong");
      const content = h("div", { class: "q-box" });
      const shown = mod === "blitz"
        ? answer.split("||").map((part) => part.trim()).join("  |  ")
        : answer;
      content.append(h("div", { class: "answer-line", text: `Правильный ответ: ${shown}` }));
      const rows = h("div", { class: "verdict-rows" });
      const describe = (r) => {
        const said = r.reason === "skip" ? "пропуск"
          : r.reason === "timeout" ? "время вышло" : (r.text || "пусто");
        const delta = E.scoreDelta(stake, mod, r.ok);
        const score = delta > 0 ? `+${delta}` : delta < 0 ? `-${Math.abs(delta)}` : "0";
        const extra = mod === "safe" && !r.ok ? " (без риска)" : "";
        return `${r.player}: ${said.slice(0, 40)}\n${r.ok ? "ВЕРНО" : "НЕВЕРНО"} ${score}${extra}`;
      };
      for (const r of results) {
        const row = h("button", { class: "verdict " + (r.ok ? "good" : "bad") }, describe(r));
        if (!this.noHost) {
          row.addEventListener("click", () => {
            r.ok = !r.ok;
            row.textContent = describe(r);
            row.classList.toggle("good", r.ok);
            row.classList.toggle("bad", !r.ok);
          });
        }
        rows.append(row);
      }
      content.append(rows);

      let done = false;
      const finishNext = () => {
        if (done) return;
        done = true;
        Modal.stopTimers();
        this.finish(theme, value, stake,
          results.map((r) => [r.player, r.ok]),
          mod, results.map((r) => r.reason), final);
      };

      if (this.noHost) {
        const info = h("div", { class: "hint" });
        content.append(info);
        this.show("Результат", content);
        let left = AUTO_NEXT_SECONDS;
        info.textContent = `Дальше через ${left}...`;
        Modal.every(() => {
          left -= 1;
          if (left <= 0) finishNext();
          else info.textContent = `Дальше через ${left}...`;
        }, 1000);
      } else {
        content.append(h("div", { class: "hint", text: "Ведущий: нажмите на строку, чтобы изменить вердикт" }));
        content.append(h("button", { class: "btn green", onclick: finishNext }, "Дальше"));
        this.show("Результат", content);
      }
    }

    finish(theme, value, stake, verdicts, mod, reasons, final) {
      Modal.closeAll();
      if (!final) {
        this.used.add(`${theme}|${value}`);
        const vid = this.variantIds[`${theme}|${value}`];
        if (vid) State.markUsed(vid);
      }
      this.stats.asked += 1;
      let fastCounted = false;
      verdicts.forEach(([player, correct], i) => {
        const reason = reasons && reasons[i] ? reasons[i] : (correct ? "answer" : "wrong");
        this.scores[player] = (this.scores[player] || 0) + E.scoreDelta(stake, mod, correct);
        if (correct) {
          this.stats.correct += 1;
          this.stats.streak += 1;
          this.stats.max_streak = Math.max(this.stats.max_streak, this.stats.streak);
          if (reason === "blitz_full") this.stats.blitz_full += 1;
          if (mod === "cat") this.stats.cat_correct += 1;
          if (mod === "auction") this.stats.auction_correct += 1;
          if (this._fast && !fastCounted && reason !== "blitz" && reason !== "blitz_full") {
            fastCounted = true;
            this.stats.fast += 1;
          }
          if (final) this.stats.final_won = true;
        } else {
          this.stats.streak = 0;
          if (reason === "skip") this.stats.skipped += 1;
          else if (reason === "timeout") this.stats.timeout += 1;
          else this.stats.wrong += 1;
        }
      });
      this.turn += 1;
      this.active = null;
      if (final) {
        this.finalResults.push([
          verdicts.length ? verdicts[0][0] : "",
          Boolean(verdicts.length && verdicts[0][1]),
          stake,
        ]);
        this.finalIndex += 1;
        if (this.finalIndex < this.finalOrder.length) this.finalAsk(this.finalIndex);
        else {
          this.finalDone = true;
          this.finalActive = false;
          this.showResults();
        }
        return;
      }
      this.save();
      this.checkGameOver();
    }

    checkGameOver() {
      this.renderGame();
      if (this.used.size >= this.totalCells() && !this.finished) {
        if (this.finalRound && !this.finalDone && !this.finalActive) this.startFinal();
        else if (this.finalDone || !this.finalRound) this.showResults();
      }
    }

    // ------------------------------------------------------------ финал
    startFinal() {
      if (this.finished || this.finalActive || this.finalDone) return;
      this.finalActive = true;
      this.active = null;
      let choices = [];
      for (const theme of this.themes) {
        for (const [value, cell] of Object.entries(this.boardData[theme] || {})) {
          if ((cell.modifier || "") !== "blitz") choices.push([theme, Number(value)]);
        }
      }
      if (!choices.length) {
        choices = [];
        for (const theme of this.themes) {
          for (const value of Object.keys(this.boardData[theme] || {})) choices.push([theme, Number(value)]);
        }
      }
      if (!choices.length) {
        this.finalDone = true;
        this.finalActive = false;
        this.showResults();
        return;
      }
      const [theme, value] = choices[Math.floor(Math.random() * choices.length)];
      const original = App.board[theme] && App.board[theme][value];
      let playable;
      if (original) {
        playable = E.selectCellVariant(E.unpackCell(original, value), this.difficulty,
          State.history, theme, value).cell;
      } else {
        playable = this.boardData[theme][value];
      }
      this.finalTheme = theme;
      this.finalValue = value;
      this.finalCell = playable;
      this.finalOrder = this.rotatedNames();
      this.finalStakes = {};
      this.finalResults = [];
      this.finalIndex = 0;
      this.finalStakesStep(0);
    }

    finalStakesStep(index) {
      if (index >= this.finalOrder.length) {
        this.finalAsk(0);
        return;
      }
      const player = this.finalOrder[index];
      const score = this.scores[player];
      const limit = score > 0 ? Math.max(100, Math.floor(score / 100) * 100) : 100;
      const def = Math.min(500, limit);
      const stakeIn = h("input", { class: "input", type: "number", inputmode: "numeric", value: String(def), min: "100", max: String(limit) });
      const error = h("div", { class: "hint error" });
      const adjust = (delta) => {
        const cur = /^\d+$/.test(stakeIn.value) ? parseInt(stakeIn.value, 10) : def;
        stakeIn.value = String(Math.max(100, Math.min(limit, cur + delta)));
      };
      const go = () => {
        if (!/^\d+$/.test(stakeIn.value)) {
          error.textContent = "Введите целое число.";
          return;
        }
        const stake = Number(stakeIn.value);
        if (stake < 100 || stake > limit) {
          error.textContent = `Ставка от 100 до ${limit}.`;
          return;
        }
        this.finalStakes[player] = stake;
        this.finalStakesStep(index + 1);
      };
      const content = h("div", { class: "q-box" },
        h("div", { class: "q-text big", text: "ФИНАЛЬНЫЙ РАУНД" }),
        h("div", { class: "q-text", text: `Игрок: ${player}\nСчёт: ${score}\nСтавка (от 100 до ${limit}):` }),
        h("div", { class: "row" },
          h("button", { class: "btn grey", onclick: () => adjust(-100) }, "-100"),
          stakeIn,
          h("button", { class: "btn grey", onclick: () => adjust(100) }, "+100")),
        error,
        h("button", { class: "btn green", onclick: go }, "Готово"));
      this.show(`Финал: ставка ${index + 1} из ${this.finalOrder.length}`, content);
    }

    finalAsk(index) {
      if (index >= this.finalOrder.length) {
        this.finalDone = true;
        this.finalActive = false;
        this.showResults();
        return;
      }
      const player = this.finalOrder[index];
      const stake = this.finalStakes[player] || 100;
      this.handoff(player, () => {
        this.runQuestion(this.finalTheme, this.finalValue, [player],
          { stake, mod: "", final: true, cell: this.finalCell });
      }, "Финал", `Ставка: ${stake}`);
    }

    // ------------------------------------------------------------ итоги
    showResults() {
      if (this.finished) return;
      this.finished = true;
      Modal.closeAll();
      this.active = null;
      const ranking = Object.entries(this.scores).sort((a, b) => b[1] - a[1]);
      const winners = ranking.length
        ? ranking.filter(([, score]) => score === ranking[0][1]).map(([name]) => name)
        : [];
      const record = {
        date: nowStamp(),
        mode: this.difficulty,
        players: this.names.map((name) => ({ name, score: this.scores[name] })),
        winner: winners,
        best_score: ranking.length ? ranking[0][1] : 0,
        themes: this.themes.slice(),
        stats: Object.assign({}, this.stats),
        final_round: this.finalRound,
        final_done: this.finalDone,
      };
      let fresh = [];
      try { fresh = State.addGame(record); } catch (err) { fresh = []; }
      State.clearSave();

      const inner = h("div", { class: "q-box" });
      for (let i = 0; i < ranking.length; i += 1) {
        inner.append(h("div", { class: "q-text", text: `${i + 1}. ${ranking[i][0]} — ${ranking[i][1]}` }));
      }
      inner.append(h("div", { class: "q-head", text: (winners.length === 1 ? "Победитель: " : "Ничья: ") + winners.join(", ") }));
      const st = this.stats;
      inner.append(h("div", { class: "hint", text: `Верных: ${st.correct} · неверных: ${st.wrong} · пропусков: ${st.skipped} · по таймеру: ${st.timeout}` }));
      const finalNote = st.final_won ? "выигран" : (this.finalDone ? "сыгран" : "не игрался");
      inner.append(h("div", { class: "hint", text: `Лучшая серия: ${st.max_streak} · блиц полностью: ${st.blitz_full} · финал: ${finalNote}` }));
      if (this.finalRound && this.finalDone && Object.keys(this.finalStakes).length) {
        inner.append(h("div", { class: "hint", text: "Ставки финала: " + this.finalOrder.map((p) => `${p} — ${this.finalStakes[p] || 0}`).join(", ") }));
      }
      if (fresh.length) {
        inner.append(h("div", { class: "q-head", text: "Новые достижения:" }));
        for (const item of fresh) inner.append(h("div", { class: "achievement unlocked", text: `+ ${item.title} — ${item.desc}` }));
      } else {
        inner.append(h("div", { class: "hint", text: "Новых достижений нет." }));
      }
      inner.append(h("div", { class: "row" },
        h("button", { class: "btn panel", onclick: () => openRecords() }, "Рекорды"),
        h("button", { class: "btn green", onclick: () => this.toMenu() }, "В меню")));
      Modal.open("Итоги", inner);
    }

    toMenu() {
      Modal.closeAll();
      this.active = null;
      document.getElementById("game-screen").classList.add("hidden");
      document.getElementById("setup-screen").classList.remove("hidden");
      refreshSetup();
    }
  }

  // ---------------------------------------------------------------- настройка
  const setup = {
    themeSelected: new Map(),
    roundTable: false,
    noHost: false,
    finalRound: true,
  };

  function initSetup() {
    const timer = document.getElementById("timer-select");
    for (const seconds of TIMER_VALUES) timer.append(h("option", { value: String(seconds) }, `Таймер: ${seconds} с`));
    timer.value = "30";
    const cats = document.getElementById("cats-select");
    for (let n = 0; n <= 6; n += 1) cats.append(h("option", { value: String(n) }, `Случайные коты: ${n}`));
    cats.value = "2";
    const diff = document.getElementById("difficulty-select");
    for (const [key, label] of Object.entries(E.DIFFICULTY_MODE_LABELS)) {
      diff.append(h("option", { value: key }, `Сложность: ${label}`));
    }
    diff.value = "hard";
    const random = document.getElementById("random-select");
    random.append(h("option", { value: "0" }, "Темы: вручную"));
    for (const n of RANDOM_SET_VALUES) random.append(h("option", { value: String(n) }, `Случайно: ${n} тем`));

    for (const theme of Object.keys(App.board)) setup.themeSelected.set(theme, true);
    renderThemes();

    document.getElementById("theme-search").addEventListener("input", renderThemes);
    document.getElementById("themes-all").addEventListener("click", () => {
      for (const theme of setup.themeSelected.keys()) setup.themeSelected.set(theme, true);
      renderThemes();
    });
    document.getElementById("themes-none").addEventListener("click", () => {
      for (const theme of setup.themeSelected.keys()) setup.themeSelected.set(theme, false);
      renderThemes();
    });
    document.getElementById("host-toggle").addEventListener("click", (ev) => {
      setup.noHost = !setup.noHost;
      ev.currentTarget.textContent = setup.noHost ? "Без ведущего (авто)" : "С ведущим";
    });
    document.getElementById("table-toggle").addEventListener("click", (ev) => {
      setup.roundTable = !setup.roundTable;
      ev.currentTarget.textContent = setup.roundTable ? "Круглый стол" : "Ходы по очереди";
    });
    document.getElementById("final-toggle").addEventListener("click", (ev) => {
      setup.finalRound = !setup.finalRound;
      ev.currentTarget.textContent = setup.finalRound ? "Финал: вкл" : "Финал: выкл";
    });
    document.getElementById("sound-toggle").addEventListener("click", (ev) => {
      Sounds.enabled = !Sounds.enabled;
      ev.currentTarget.textContent = Sounds.enabled ? "Звук: вкл" : "Звук: выкл";
    });
    document.getElementById("records-btn").addEventListener("click", openRecords);
    document.getElementById("start-btn").addEventListener("click", startGame);
    document.getElementById("continue-btn").addEventListener("click", continueGame);
    document.getElementById("exit-btn").addEventListener("click", () => {
      const game = App.currentGame;
      if (!game) return;
      const content = h("div", { class: "q-box" },
        h("div", { class: "q-text", text: "Завершить игру и показать итоги?" }),
        h("button", { class: "btn danger", onclick: () => game.showResults() }, "Да, завершить"),
        h("button", {
          class: "btn panel",
          onclick: () => { game.save(); game.toMenu(); },
        }, "Сохранить и выйти в меню"),
        h("button", {
          class: "btn green",
          onclick: () => {
            Modal.closeAll();
            game.active = null;
            game.renderGame();
          },
        }, "Продолжить игру"));
      Modal.open("Выход", content);
    });
    refreshSetup();
  }

  function renderThemes() {
    const list = document.getElementById("themes-list");
    const query = document.getElementById("theme-search").value.trim().toLowerCase();
    list.innerHTML = "";
    for (const theme of Object.keys(App.board)) {
      if (query && !theme.toLowerCase().includes(query)) continue;
      const selected = setup.themeSelected.get(theme);
      list.append(h("button", {
        class: "theme-chip" + (selected ? " selected" : ""),
        onclick: () => {
          setup.themeSelected.set(theme, !setup.themeSelected.get(theme));
          renderThemes();
        },
      }, `[ ${selected ? "+" : " "} ]  ${theme}`));
    }
    const total = Object.keys(App.board).length;
    const selectedCount = [...setup.themeSelected.values()].filter(Boolean).length;
    const shown = list.children.length;
    document.getElementById("themes-count").textContent =
      `Выбрано тем: ${selectedCount} из ${total}` + (query ? ` · показано: ${shown}` : "");
  }

  function refreshSetup() {
    document.getElementById("continue-btn").disabled = !State.hasSave();
  }

  function alertMessage(title, text) {
    const content = h("div", { class: "q-box" },
      h("div", { class: "q-text", text }),
      h("button", { class: "btn grey", onclick: () => Modal.close() }, "Ок"));
    Modal.open(title, content, { closable: true });
  }

  function startGame() {
    const raw = document.getElementById("players-input").value;
    const names = [];
    for (const part of raw.split(",")) {
      const trimmed = part.trim().slice(0, 16);
      if (!trimmed) continue;
      let name = trimmed;
      let n = 2;
      while (names.includes(name)) {
        name = `${trimmed} (${n})`;
        n += 1;
      }
      names.push(name);
    }
    if (!names.length) return alertMessage("Ошибка", "Введите хотя бы одного игрока.");
    if (names.length > MAX_PLAYERS) return alertMessage("Ошибка", `Не больше ${MAX_PLAYERS} игроков.`);
    let selected = Object.keys(App.board).filter((t) => setup.themeSelected.get(t));
    if (!selected.length) return alertMessage("Ошибка", "Выберите хотя бы одну тему.");
    const count = Number(document.getElementById("random-select").value) || 0;
    if (count && selected.length > count) selected = sample(selected, count);
    const game = new Game({
      names,
      themes: selected,
      seconds: Number(document.getElementById("timer-select").value),
      cats: Number(document.getElementById("cats-select").value),
      roundTable: setup.roundTable,
      noHost: setup.noHost,
      difficulty: document.getElementById("difficulty-select").value,
      finalRound: setup.finalRound,
    });
    App.currentGame = game;
    game.start();
    return undefined;
  }

  function continueGame() {
    const data = State.loadSave();
    if (!data) {
      refreshSetup();
      return alertMessage("Продолжить", "Сохранённой игры нет.");
    }
    const themes = (data.themes || []).filter((t) => App.board[t]);
    if (!themes.length || !(data.names || []).length) {
      State.clearSave();
      refreshSetup();
      return alertMessage("Продолжить", "Сохранённая игра устарела и удалена.");
    }
    const game = Game.resume(data);
    App.currentGame = game;
    game.start();
    return undefined;
  }

  function openRecords() {
    const summary = State.summary();
    const content = h("div", { class: "q-box" });
    content.append(h("div", {
      class: "records-summary",
      text: `Партий: ${summary.games} · Рекорд: ${summary.best} · Верных ответов всего: ${summary.correct}`,
    }));
    if (summary.bestGames.length) {
      content.append(h("h3", { text: "Лучшие партии" }));
      for (const g of summary.bestGames) {
        const winner = (g.winner || []).join(", ") || "—";
        content.append(h("div", {
          class: "record-row",
          text: `${g.date || ""} · ${winner} · ${g.best_score || 0} очк. (${E.DIFFICULTY_MODE_LABELS[g.mode] || g.mode || ""})`,
        }));
      }
    }
    const unlocked = State.unlocked();
    content.append(h("h3", { text: `Достижения (${unlocked.size} из ${E.ACHIEVEMENTS.length})` }));
    for (const [id, title, desc] of E.ACHIEVEMENTS) {
      content.append(h("div", {
        class: "achievement" + (unlocked.has(id) ? " unlocked" : ""),
        text: `${unlocked.has(id) ? "★" : "☆"} ${title} — ${desc}`,
      }));
    }
    content.append(h("button", { class: "btn grey", onclick: () => Modal.close() }, "Закрыть"));
    Modal.open("Рекорды", content, { closable: true });
  }

  // ---------------------------------------------------------------- снег
  function initSnow() {
    const layer = document.getElementById("snow");
    if (!layer || layer.children.length) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const total = 34;
    const chars = 9;
    for (let i = 0; i < total; i += 1) {
      const flake = document.createElement("span");
      const isChar = i < chars;
      flake.className = "snowflake" + (isChar ? " snowflake-char" : "");
      const size = isChar ? 12 + Math.random() * 10 : 3 + Math.random() * 5;
      const duration = 11 + Math.random() * 14;
      if (isChar) {
        flake.textContent = "❄";
        flake.style.fontSize = `${size.toFixed(1)}px`;
        flake.style.opacity = (0.3 + Math.random() * 0.3).toFixed(2);
      } else {
        flake.style.width = `${size.toFixed(1)}px`;
        flake.style.height = `${size.toFixed(1)}px`;
        flake.style.opacity = (0.4 + Math.random() * 0.45).toFixed(2);
      }
      flake.style.left = `${(Math.random() * 100).toFixed(2)}%`;
      flake.style.animationDuration = `${duration.toFixed(2)}s`;
      flake.style.animationDelay = `${(-Math.random() * duration).toFixed(2)}s`;
      flake.style.setProperty("--drift", `${(Math.random() * 120 - 60).toFixed(0)}px`);
      layer.appendChild(flake);
    }
  }

  // ---------------------------------------------------------------- запуск
  document.addEventListener("DOMContentLoaded", () => {
    initSnow();
    Modal.init(document.getElementById("modal-root"));
    State.load();
    initSetup();
  });
})();
