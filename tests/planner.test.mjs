import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const model = script.slice(0, script.indexOf("$('#settings-form').addEventListener"));
assert.ok(model.length > 1000, 'Locate the model before UI event bindings');

function run(source) {
  const context = vm.createContext({ structuredClone, localStorage: { getItem: () => null } });
  vm.runInContext(model, context);
  return vm.runInContext(source, context);
}

test('the complete application has valid JavaScript', () => {
  assert.doesNotThrow(() => new vm.Script(script));
});

test('daily home limits hold for all budgets and weekly game combinations', () => {
  assert.equal(run(`(() => {
    const start = new Date(2026, 10, 30);
    for (const budget of [8, 15, 25]) {
      state.settings.budget = budget;
      for (let mask = 0; mask < 128; mask++) {
        state.settings.games = Array.from({length: 7}, (_, day) => ({day, time:'20:00', duration:150})).filter(g => mask & (1 << g.day));
        if (buildWeek(start).some(p => homeMinutes(p) > budget)) return false;
      }
    }
    return true;
  })()`), true);
});

test('strength respects the 48-hour game window and adjacent weeks', () => {
  assert.equal(run(`(() => {
    const start = new Date(2026, 10, 30);
    for (let mask = 0; mask < 128; mask++) {
      state.settings.games = Array.from({length: 7}, (_, day) => ({day, time:'20:00', duration:150})).filter(g => mask & (1 << g.day));
      const events = gameEvents(start, 21);
      const strength = [0, 7, 14].flatMap(n => buildWeek(plusDays(start, n))).filter(p => p.kind === 'strength').map(p => at(p.date, '12:30'));
      for (let i = 0; i < strength.length; i++) {
        const time = strength[i];
        if (i && (time-strength[i-1])/36e5 < 48) return false;
        if (events.some(g => time < g.start ? (g.start-time)/36e5 < 48 : (time-g.end)/36e5 < 48)) return false;
      }
    }
    return true;
  })()`), true);
});

test('pain stops all activity; fatigue excludes main work and court', () => {
  assert.equal(run(`(() => {
    const date = new Date(2026, 11, 2);
    state.readiness[dateKey(date)] = 'pain';
    if (planFor(date).blocks.length !== 0) return false;
    state.readiness[dateKey(date)] = 'tired';
    return planFor(date).blocks.every(b => b.id !== 'main' && b.id !== 'court');
  })()`), true);
});

test('plans contain no unavailable equipment and jumps require opt-in', () => {
  assert.equal(run(`(() => {
    state.settings.games = [];
    state.settings.jumps = false;
    const start = new Date(2026, 10, 30);
    for (let mask = 0; mask < 8; mask++) {
      state.settings.mat = !!(mask & 1);
      state.settings.band = !!(mask & 2);
      state.settings.ball = !!(mask & 4);
      const ids = buildWeek(start).flatMap(p => p.blocks.flatMap(b => b.ids));
      if (ids.some(id => !available(byId[id]) || id === 'landing')) return false;
    }
    return true;
  })()`), true);
});

test('progress keys distinguish repeated exercises in a block', () => {
  assert.equal(run(`(() => {
    const p = planFor(new Date(2026, 11, 2));
    const b = p.blocks.find(b => b.id === 'warmup');
    const keys = b.ids.map((_, i) => exerciseKey(p, b, i));
    return new Set(keys).size === keys.length;
  })()`), true);
});

test('recovery stretches skip affected zones without changing remaining completion keys', () => {
  assert.equal(run(`(() => {
    const date = new Date(2026, 11, 2), key = dateKey(date), p = {key};
    const original = makeBlocks('recovery', null, date, 'tired').find(b => b.id === 'recovery');
    state.coolZones = {[key]:{tired:['calf']}};
    const adapted = makeBlocks('recovery', null, date, 'tired').find(b => b.id === 'recovery');
    const originalKeys = Object.fromEntries(original.ids.map((id,i)=>[id,exerciseKey(p,original,i)]));
    const stable = adapted.ids.filter(id=>originalKeys[id]).every(id=>exerciseKey(p,adapted,adapted.ids.indexOf(id))===originalKeys[id]);
    delete state.coolZones;
    return !adapted.ids.includes('stretchcalf') && stable;
  })()`), true);
});

test('cool-downs fit their optional windows and keep stable keys across games and adaptations', () => {
  assert.equal(run(`(() => {
    const date = new Date(2026, 11, 2);
    const key = dateKey(date);
    state.settings.games = [{day:2,time:'10:00',duration:90},{day:2,time:'20:00',duration:90}];
    for (const mat of [true,false]) {
      state.settings.mat = mat;
      const p = planFor(date);
      const blocks = [...p.blocks,...optionalBlocks(p)];
      const keys = blocks.flatMap(b=>b.ids.map((id,i)=>exerciseKey(p,b,i)));
      if (new Set(keys).size !== keys.length) return false;
      const game = coolDown(p,p.games[0]), home = coolDown(p);
      if (game.minutes < 5 || game.minutes > 8 || home.minutes < 2 || home.minutes > 4) return false;
      if ([...game.ids,...home.ids].some(id=>!available(byId[id]))) return false;
      for (const ready of ['pain','tired']) {
        if (coolDown({...p,ready},p.games[0]).ids.join() !== 'cool-breath') return false;
        state.coolZones = {[key]:{[ready]:['calf','shoulder']}};
        for (const original of [game,home]) {
          const adapted = coolDown({...p,ready},original===game?p.games[0]:null);
          if (!adapted.ids.length || adapted.ids.some(id=>byId[id].z.some(z=>['calf','shoulder'].includes(z)))) return false;
          if (adapted.ids.some((id,i)=>original.ids.includes(id) &&
              exerciseKey(p,adapted,i)!==exerciseKey(p,original,original.ids.indexOf(id)))) return false;
        }
      }
      delete state.coolZones;
    }
    return true;
  })()`), true);
});
