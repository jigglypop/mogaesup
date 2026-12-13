// Island data and state services from 1.7.0-mogaesup.2. MIT, see LICENSE.txt.
import { DEFAULT_BUILDING_OBJECT_CATALOG as Fi } from "./catalog.js";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { context, useFrame, useThree } from "../../src/grain/host";
import * as n$4 from "../../src/grain/scene";
import { Euler, Quaternion, Vector3 } from "../../src/grain/scene";
import { create, useStore } from "zustand";
import { devtools, subscribeWithSelector } from "zustand/middleware";
import { jsx, jsxs } from "react/jsx-runtime";
import { enableMapSet, produce } from "immer";
import { immer } from "zustand/middleware/immer";
import { useShallow } from "zustand/react/shallow";
var n$7 = (() => createContext({
	runtime: null,
	revision: 0
}))();
function r() {
	return useContext(n$7).runtime;
}
function i$10() {
	return useContext(n$7).revision;
}
function e$8() {
	try {
		return "development";
	} catch {
		return;
	}
}
function t$8() {
	return e$8() === "production";
}
var n$6 = (() => e$8())();
var r$7 = (() => ({
	error: 0,
	warn: 1,
	info: 2,
	log: 3
}))();
var i$9 = (() => class e {
	constructor() {
		this.enabled = n$6 !== "production" && n$6 !== "test", this.level = "info";
	}
	static getInstance() {
		return e.instance ||= new e(), e.instance;
	}
	enable() {
		this.enabled = !0;
	}
	disable() {
		this.enabled = !1;
	}
	setLevel(e) {
		this.level = e;
	}
	isEnabled(e) {
		return this.enabled && r$7[e] <= r$7[this.level];
	}
	shouldLog(e) {
		return this.isEnabled(e);
	}
	log(e, ...t) {
		this.shouldLog("log") && console.log(`[LOG] ${e}`, ...t);
	}
	info(e, ...t) {
		this.shouldLog("info") && console.info(`[INFO] ${e}`, ...t);
	}
	warn(e, ...t) {
		this.shouldLog("warn") && console.warn(`[WARN] ${e}`, ...t);
	}
	error(e, ...t) {
		this.shouldLog("error") && console.error(`[ERROR] ${e}`, ...t);
	}
}.getInstance())();
function a$8(e, t) {
	console.error(e, t);
}
var n$5 = (() => ((e, n) => {
	let r = n.label ? ` (${n.label})` : "", i = n.suppressed ? ` +${n.suppressed} suppressed` : "";
	a$8(`[island-runtime] ${n.source}${r}${i}`, e);
}))();
var r$6 = (() => e$8() === "test" ? () => void 0 : n$5)();
function i$8(e, t, r) {
	let i = t instanceof Error ? t : Error(String(t));
	try {
		e(i, r);
	} catch (e) {
		n$5(e instanceof Error ? e : Error(String(e)), { source: "error-sink" });
	}
}
var a$7 = (() => ((e, t) => i$8(r$6, e, t)))();
var o$7 = (() => (() => ({
	lastReportMs: -Infinity,
	suppressed: 0
})))();
function s$6(e, t, n, r, i = a$7) {
	if (t >= e.lastReportMs && t - e.lastReportMs < 1e3) {
		e.suppressed++;
		return;
	}
	let o = e.suppressed;
	e.lastReportMs = t, e.suppressed = 0, i(n, o > 0 ? {
		...r,
		suppressed: o
	} : r);
}
var u$6 = (() => class {
	constructor(e, t, n) {
		this.capabilities = {
			hasAsync: !0,
			hasMetrics: !0,
			hasState: !0,
			hasEvents: !1
		}, this._isDisposed = !1, this._updateCount = 0, this.options = { ...n }, this.stateInitializer = e, this.metricsInitializer = t, this.state = this.createInitialState(e, this.options.initialState), this.metrics = this.createInitialMetrics(t, this.options.initialMetrics);
	}
	createInitialState(e, t) {
		return {
			...typeof e == "function" ? e(t) : {
				...e,
				...t
			},
			lastUpdate: 0
		};
	}
	createInitialMetrics(e, t) {
		return {
			...typeof e == "function" ? e(t) : {
				...e,
				...t
			},
			frameTime: 0
		};
	}
	async init() {}
	async start() {}
	pause() {}
	resume() {}
	update(e) {
		let t = this.createUpdateArgs(e);
		this.performUpdateWithArgs(t);
	}
	createDefaultUpdateArgs(e) {
		return e;
	}
	performUpdateWithArgs(e) {
		if (this._isDisposed) throw Error("Cannot update disposed system");
		let t = performance.now();
		this._updateCount++, this.state.lastUpdate = Date.now(), this.beforeUpdate(e), this.performUpdate(e);
		let n = performance.now();
		this.metrics.frameTime = n - t, this.updateMetrics(e.deltaTime), this.afterUpdate(e);
	}
	beforeUpdate(e) {}
	afterUpdate(e) {}
	updateMetrics(e) {}
	getState() {
		return this.state;
	}
	getMetrics() {
		return this.metrics;
	}
	get isDisposed() {
		return this._isDisposed;
	}
	get updateCount() {
		return this._updateCount;
	}
	reset() {
		let e = typeof this.stateInitializer == "function" ? this.stateInitializer : this.state, t = typeof this.metricsInitializer == "function" ? this.metricsInitializer : this.metrics, n = this.createInitialState(e, this.options.initialState), r = this.createInitialMetrics(t, this.options.initialMetrics);
		this.state = n, this.metrics = r, this._updateCount = 0, this.onReset();
	}
	onReset() {}
	dispose() {
		this._isDisposed ||= (this.onDispose(), !0);
	}
	onDispose() {}
})();
var d = (() => [
	"input",
	"script",
	"prePhysics",
	"postPhysics",
	"animation",
	"lateUpdate",
	"camera",
	"effects",
	"snapshot"
])();
var f = (() => 10)();
function p$8(e, t) {
	return e.order - t.order || e.sequence - t.sequence;
}
var m$9 = (() => d.indexOf("postPhysics"))();
var h$8 = (() => class {
	constructor(e = a$7) {
		this.report = e, this.phases = new Map(), this.metrics = new Map(), this.sequence = 0, this.ticking = !1, this.needsCompaction = !1, this.metricsEnabled = !1, this.hosts = [], this.generation = 0, this.frameNumber = 0, this.lastPhaseIndex = Infinity, this.lastActivity = -Infinity, d.forEach((e) => {
			this.phases.set(e, []), this.metrics.set(e, {
				calls: 0,
				totalMs: 0,
				lastMs: 0
			});
		});
	}
	add(e, t, n = {}) {
		let i = this.phases.get(e);
		if (!i) throw Error(`[FrameScheduler Error]: 알 수 없는 프레임 단계 ${e}`);
		let a = {
			callback: t,
			order: n.order ?? 0,
			sequence: this.sequence++,
			throttleMs: Math.max(0, n.throttleMs ?? 0),
			lastRunMs: -Infinity,
			enabled: n.enabled,
			label: n.label ?? e,
			active: !0,
			errors: o$7()
		};
		return this.ticking ? (i.push(a), this.needsCompaction = !0) : (i.push(a), i.sort(p$8)), () => {
			if (a.active) {
				if (a.active = !1, this.ticking) {
					this.needsCompaction = !0;
					return;
				}
				this.compactPhase(i);
			}
		};
	}
	tick(e, t) {
		for (let n = 0; n < d.length; n++) this.tickPhase(n, e, t);
	}
	tickBeforePhysics(e, t) {
		for (let n = 0; n < m$9; n++) this.tickPhase(n, e, t);
	}
	tickAfterPhysics(e, t) {
		for (let n = m$9; n < d.length; n++) this.tickPhase(n, e, t);
	}
	tickPhase(e, t, n) {
		let r = d[e];
		if (!r) return;
		e <= this.lastPhaseIndex && this.frameNumber++, this.lastPhaseIndex = e;
		let i = this.phases.get(r);
		if (i.length !== 0) {
			this.ticking = !0;
			try {
				let e = this.metricsEnabled ? performance.now() : 0, a = i.length;
				for (let e = 0; e < a; e++) this.runEntry(i[e], t, n);
				this.metricsEnabled && this.recordMetrics(r, performance.now() - e);
			} finally {
				this.ticking = !1;
			}
			this.needsCompaction && (this.needsCompaction = !1, this.phases.forEach((e) => {
				this.compactPhase(e), e.sort(p$8);
			}));
		}
	}
	runEntry(e, n, r) {
		if (e.active && (!e.enabled || e.enabled())) {
			if (e.throttleMs > 0) {
				if (r >= e.lastRunMs && r - e.lastRunMs < e.throttleMs) return;
				e.lastRunMs = r;
			}
			try {
				e.callback(n, r);
			} catch (n) {
				s$6(e.errors, r, n, {
					source: "frame",
					label: e.label
				}, this.report);
			}
		}
	}
	compactPhase(e) {
		let t = 0;
		for (let n = 0; n < e.length; n++) {
			let r = e[n];
			r.active && (e[t++] = r);
		}
		e.length = t;
	}
	recordMetrics(e, t) {
		let n = this.metrics.get(e);
		n.calls++, n.totalMs += t, n.lastMs = t;
	}
	attachHost(e) {
		return this.hosts.push(e), () => {
			let t = this.hosts.indexOf(e);
			t >= 0 && this.hosts.splice(t, 1);
		};
	}
	hasHost() {
		return this.hosts.length > 0;
	}
	hostCount() {
		return this.hosts.length;
	}
	isTickOwner(e) {
		return this.hosts[0] === e;
	}
	getFrame() {
		return this.frameNumber;
	}
	markActivity(e = performance.now()) {
		e > this.lastActivity && (this.lastActivity = e);
	}
	getLastActivity() {
		return this.lastActivity;
	}
	getGeneration() {
		return this.generation;
	}
	setMetricsEnabled(e) {
		this.metricsEnabled = e;
	}
	isMetricsEnabled() {
		return this.metricsEnabled;
	}
	getMetrics(e) {
		return this.metrics.get(e);
	}
	resetMetrics() {
		this.metrics.forEach((e) => {
			e.calls = 0, e.totalMs = 0, e.lastMs = 0;
		});
	}
	count(e) {
		let t = 0;
		return this.phases.forEach((n, r) => {
			if (!(e && r !== e)) for (let e = 0; e < n.length; e++) n[e].active && t++;
		}), t;
	}
	clear() {
		this.generation++, this.phases.forEach((e) => {
			e.forEach((e) => {
				e.active = !1;
			}), this.ticking || (e.length = 0);
		}), this.ticking && (this.needsCompaction = !0);
	}
})();
var g$8 = (() => new h$8())();
var _$5 = (() => 1e3)();
function v$7(e) {
	return "elapsed" in e && typeof e.elapsed == "number" ? e.elapsed : "clock" in e && typeof e.clock == "object" && e.clock !== null && "elapsedTime" in e.clock && typeof e.clock.elapsedTime == "number" ? e.clock.elapsedTime : performance.now() / _$5;
}
function y$8(e) {
	return v$7(e) * _$5;
}
var b$7 = (() => -100)();
var C$5 = (() => createContext(null))();
var w$7 = (() => context ?? C$5)();
var T$8 = (() => new WeakMap())();
var E$7 = (() => new WeakMap())();
var D$7 = (() => typeof window > "u" ? useEffect : useLayoutEffect)();
function O() {
	let t = k$5(), n = r();
	if (!t) return g$8;
	let r$26 = T$8.get(t);
	return r$26 || (r$26 = new h$8(n?.reportError), T$8.set(t, r$26)), r$26;
}
function k$5() {
	return useContext(w$7);
}
function A$3(e, t) {
	let { subscribe: n } = t.getState().internal, r = (t, n) => ({ current: (r, i) => {
		if (e.hasHost()) return;
		let a = y$8(r);
		for (let r = t; r < n; r++) e.tickPhase(r, i, a);
	} }), i = n(r(0, m$9), b$7, t), a = n(r(m$9, d.length), -1, t);
	return () => {
		i(), a();
	};
}
function j$6(e, t) {
	if (!t || e === g$8) return () => void 0;
	let n = E$7.get(e);
	n || (n = {
		refs: 0,
		release: A$3(e, t)
	}, E$7.set(e, n));
	let r = n;
	r.refs++;
	let i = !1;
	return () => {
		i || (i = !0, r.refs--, !(r.refs > 0) && (r.release(), E$7.delete(e)));
	};
}
function M(e, t, n = {}) {
	let r = useRef(t);
	r.current = t;
	let i = useRef(n.enabled);
	i.current = n.enabled;
	let a = O(), o = k$5(), { scheduler: s = a, active: l = !0, order: u, throttleMs: d, label: f } = n;
	D$7(() => {
		if (!l) return;
		let t = s.add(e, (e, t) => {
			let n = i.current;
			(!n || n()) && r.current(e, t);
		}, {
			...u === void 0 ? {} : { order: u },
			...d === void 0 ? {} : { throttleMs: d },
			...f === void 0 ? {} : { label: f }
		}), n = s === a ? j$6(s, o) : void 0;
		return () => {
			n?.(), t();
		};
	}, [
		l,
		a,
		o,
		f,
		u,
		e,
		s,
		d
	]);
}
var i$7 = (() => new Set([
	"greater",
	"less",
	"equals",
	"notEquals"
]))();
var a$6 = (() => new Set(["true", "false"]))();
function o$6(e) {
	return e === void 0 || Number.isFinite(e);
}
function s$5(e, t, n) {
	let r = t.default;
	r !== void 0 && ((t.type === "float" ? typeof r == "number" && Number.isFinite(r) : typeof r == "boolean") || n.push({
		code: "invalid-parameter-default",
		path: `parameters.${e}`,
		message: `기본값이 ${t.type} 형식이 아닙니다`
	}));
}
function c$6(e, t, n, r) {
	let o = t[e.parameter];
	if (!o) {
		r.push({
			code: "unknown-parameter",
			path: n,
			message: `알 수 없는 파라미터: ${e.parameter}`
		});
		return;
	}
	let { operator: s } = e;
	o.type === "float" && i$7.has(s) && Number.isFinite(e.value) || o.type === "bool" && a$6.has(s) || o.type === "trigger" && s === "trigger" || r.push({
		code: "invalid-condition",
		path: n,
		message: `${o.type} 파라미터 ${e.parameter}에 ${s} 조건을 쓸 수 없습니다`
	});
}
function l$5(e, t, n, r) {
	if (o$6(e.speed) || r.push({
		code: "invalid-number",
		path: `${n}.speed`,
		message: "속도는 유한한 숫자여야 합니다"
	}), e.kind === "clip") {
		e.clip.trim() || r.push({
			code: "invalid-blend",
			path: `${n}.clip`,
			message: "클립 이름이 비어 있습니다"
		});
		return;
	}
	if (t[e.parameter]?.type !== "float" && r.push({
		code: "unknown-parameter",
		path: `${n}.parameter`,
		message: `blend1D 파라미터는 float이어야 합니다: ${e.parameter}`
	}), e.children.length === 0) {
		r.push({
			code: "invalid-blend",
			path: `${n}.children`,
			message: "blend1D 자식이 없습니다"
		});
		return;
	}
	for (let t = 0; t < e.children.length; t++) {
		let i = e.children[t], a = e.children[t - 1];
		i && (!Number.isFinite(i.threshold) || a && i.threshold <= a.threshold) && r.push({
			code: "invalid-blend",
			path: `${n}.children[${t}]`,
			message: "blend1D 임계값은 유한하고 오름차순이어야 합니다"
		});
	}
}
function u$5(e, t, n, r) {
	let i = `layers[${t}]`;
	if (e.states.length === 0) {
		r.push({
			code: "empty-layer",
			path: i,
			message: `레이어 ${e.name}에 상태가 없습니다`
		});
		return;
	}
	e.weight !== void 0 && !(e.weight >= 0 && e.weight <= 1) && r.push({
		code: "invalid-number",
		path: `${i}.weight`,
		message: "레이어 가중치는 0~1이어야 합니다"
	});
	let a = new Set();
	e.states.forEach((e, t) => {
		let o = `${i}.states[${t}]`;
		a.has(e.name) && r.push({
			code: "duplicate-state",
			path: o,
			message: `중복 상태: ${e.name}`
		}), a.add(e.name), l$5(e.motion, n, `${o}.motion`, r), e.events?.forEach((e, t) => {
			(!e.name || !(e.time >= 0 && e.time <= 1)) && r.push({
				code: "invalid-event",
				path: `${o}.events[${t}]`,
				message: "이벤트 이름이 필요하고 시간은 0~1이어야 합니다"
			});
		});
	}), a.has(e.defaultState) || r.push({
		code: "missing-default-state",
		path: `${i}.defaultState`,
		message: `기본 상태가 없습니다: ${e.defaultState}`
	}), e.transitions?.forEach((e, t) => {
		let s = `${i}.transitions[${t}]`;
		(e.from !== "*" && !a.has(e.from) || !a.has(e.to)) && r.push({
			code: "missing-transition-state",
			path: s,
			message: `전이 상태를 찾을 수 없습니다: ${e.from} -> ${e.to}`
		}), (!o$6(e.duration) || (e.duration ?? 0) < 0) && r.push({
			code: "invalid-number",
			path: `${s}.duration`,
			message: "전이 시간은 0 이상이어야 합니다"
		}), (!o$6(e.exitTime) || (e.exitTime ?? 0) < 0) && r.push({
			code: "invalid-number",
			path: `${s}.exitTime`,
			message: "exitTime은 0 이상이어야 합니다"
		}), e.conditions?.forEach((e, t) => {
			c$6(e, n, `${s}.conditions[${t}]`, r);
		});
	});
}
function d$6(e) {
	let t = [], n = e.parameters ?? {};
	e.id.trim() || t.push({
		code: "empty-controller-id",
		path: "id",
		message: "컨트롤러 id가 비어 있습니다"
	}), Object.entries(n).forEach(([e, n]) => {
		s$5(e, n, t);
	}), e.layers.length === 0 && t.push({
		code: "no-layers",
		path: "layers",
		message: "레이어가 하나 이상 필요합니다"
	});
	let r = new Set();
	return e.layers.forEach((e, i) => {
		r.has(e.name) && t.push({
			code: "duplicate-layer",
			path: `layers[${i}]`,
			message: `중복 레이어: ${e.name}`
		}), r.add(e.name), u$5(e, i, n, t);
	}), {
		valid: t.length === 0,
		issues: t
	};
}
var f$9 = (() => .25)();
var p$7 = (() => 1)();
var m$8 = (() => 1e-6)();
var h$7 = (() => 4)();
function g$7(e) {
	return {
		definition: e,
		loop: e.motion.loop ?? !0,
		speed: e.motion.speed ?? 1
	};
}
function _$4(e, t, n) {
	let r = e.children, i = r.length - 1, a = r[0], o = r[i];
	if (!a || !o) return 0;
	if (t <= a.threshold) return +(n === 0);
	if (t >= o.threshold) return +(n === i);
	for (let e = 0; e < i; e++) {
		let i = r[e], a = r[e + 1];
		if (!i || !a || t >= a.threshold) continue;
		let o = (t - i.threshold) / (a.threshold - i.threshold);
		return n === e ? 1 - o : n === e + 1 ? o : 0;
	}
	return 0;
}
var v$6 = (() => class {
	constructor(e, t) {
		this.parameters = new Map(), this.trackPool = [], this.listeners = new Set(), this.warnedParameters = new Set(), this.enabled = !0, this.speed = 1, this.dominantClip = "", this.disposed = !1;
		let n = d$6(e);
		if (!n.valid) {
			let t = n.issues[0];
			throw Error(`[AnimatorRuntime Error]: 잘못된 컨트롤러 ${e.id} (${t?.path}: ${t?.message})`);
		}
		this.controllerId = e.id, this.binding = t, Object.entries(e.parameters ?? {}).forEach(([e, t]) => {
			let n = t.type === "float" && 0;
			this.parameters.set(e, {
				type: t.type,
				value: t.default ?? n
			});
		}), this.layers = e.layers.map((e, t) => this.createLayer(e, t)), this.layers.forEach((e) => this.enterState(e, e.current, 0)), this.dominantClip = this.computeDominantClip();
	}
	createLayer(e, t) {
		let n = new Map();
		e.states.forEach((e) => n.set(e.name, g$7(e)));
		let r = (e) => ({
			to: n.get(e.to),
			duration: e.duration ?? .25,
			exitTime: e.exitTime,
			canTransitionToSelf: e.canTransitionToSelf ?? !1,
			conditions: e.conditions ?? []
		}), i = [], a = new Map();
		return e.transitions?.forEach((e) => {
			if (e.from === "*") {
				i.push(r(e));
				return;
			}
			let t = a.get(e.from) ?? [];
			t.push(r(e)), a.set(e.from, t);
		}), {
			index: t,
			name: e.name,
			weight: t === 0 ? 1 : e.weight ?? 1,
			states: n,
			anyTransitions: i,
			stateTransitions: a,
			current: n.get(e.defaultState),
			logicTime: 0,
			tracks: [],
			outputTrack: null,
			override: null,
			overrideStates: new Map()
		};
	}
	setFloat(e, t) {
		let n = this.getSlot(e, "float");
		n && (n.value = t);
	}
	setBool(e, t) {
		let n = this.getSlot(e, "bool");
		n && (n.value = t);
	}
	setTrigger(e) {
		let t = this.getSlot(e, "trigger");
		t && (t.value = !0);
	}
	resetTrigger(e) {
		let t = this.getSlot(e, "trigger");
		t && (t.value = !1);
	}
	setParameter(e, t) {
		let n = this.parameters.get(e);
		if (!n) {
			this.warnUnknownParameter(e);
			return;
		}
		(n.type === "float" && typeof t == "number" || n.type !== "float" && typeof t == "boolean") && (n.value = t);
	}
	getParameter(e) {
		return this.parameters.get(e)?.value;
	}
	getParameterNames() {
		return Array.from(this.parameters.keys());
	}
	getSlot(e, t) {
		let n = this.parameters.get(e);
		return !n || n.type !== t ? (this.warnUnknownParameter(e), null) : n;
	}
	warnUnknownParameter(e) {
		this.warnedParameters.has(e) || (this.warnedParameters.add(e), i$9.warn(`[AnimatorRuntime] ${this.controllerId}: 파라미터 ${e}가 없거나 형식이 다릅니다`));
	}
	onEvent(e) {
		return this.listeners.add(e), () => {
			this.listeners.delete(e);
		};
	}
	setSpeed(e) {
		Number.isFinite(e) && e >= 0 && (this.speed = e);
	}
	getSpeed() {
		return this.speed;
	}
	setLayerWeight(e, t) {
		let n = this.layers[e];
		n && Number.isFinite(t) && (n.weight = Math.min(1, Math.max(0, t)));
	}
	getLayerWeight(e) {
		return this.layers[e]?.weight ?? 0;
	}
	setEnabled(e) {
		this.enabled !== e && (this.enabled = e, e || (this.binding.beginFrame(), this.binding.endFrame()));
	}
	isEnabled() {
		return this.enabled;
	}
	getCurrentState(e = 0) {
		return this.layers[e]?.current.definition.name ?? "";
	}
	getDominantClip() {
		return this.dominantClip;
	}
	getLayerStatus() {
		return this.layers.map((e) => ({
			name: e.name,
			state: e.current.definition.name,
			normalizedTime: e.logicTime,
			weight: e.weight,
			override: e.override?.definition.name ?? null
		}));
	}
	play(e, n = f$9, r = 0) {
		let i = this.layers[r];
		if (!i) return !1;
		let a = i.states.get(e);
		if (a) return this.enterState(i, a, n), !0;
		if (!this.binding.hasClip(i.index, e)) return i$9.warn(`[AnimatorRuntime] ${this.controllerId}: 상태나 클립이 없습니다: ${e}`), !1;
		let o = i.overrideStates.get(e);
		return o || (o = g$7({
			name: e,
			motion: {
				kind: "clip",
				clip: e
			}
		}), i.overrideStates.set(e, o)), i.override = o, this.crossFadeTo(i, o, n), !0;
	}
	update(e) {
		if (this.disposed || !this.enabled) return !1;
		let t = Math.max(0, e) * this.speed, n = !1;
		for (let e = 0; e < this.layers.length; e++) {
			let r = this.layers[e];
			r.logicTime += t * r.current.speed / this.getMotionDuration(r, r.current), this.advanceTracks(r, t), this.evaluateTransitions(r) && (n = !0), this.updateFades(r, t);
		}
		this.apply();
		let r = this.computeDominantClip();
		return r !== this.dominantClip && (this.dominantClip = r, n = !0), n;
	}
	advanceTracks(e, t) {
		for (let n = 0; n < e.tracks.length; n++) {
			let r = e.tracks[n];
			r.normalizedTime += t * r.state.speed / this.getMotionDuration(e, r.state), !r.state.loop && r.normalizedTime > 1 && (r.normalizedTime = 1), r === e.outputTrack && this.fireEvents(e, r), r.previousNormalizedTime = r.normalizedTime;
		}
	}
	fireEvents(e, t) {
		let n = t.state.definition.events;
		if (!n || n.length === 0 || this.listeners.size === 0) return;
		let r = t.previousNormalizedTime, i = t.normalizedTime;
		for (let a = 0; a < n.length; a++) {
			let o = n[a], s = Math.floor(r - o.time) + 1, c = 0;
			for (; s + o.time <= i && c < h$7;) (t.state.loop || s === 0) && this.emit(e, t.state, o.name), s++, c++;
		}
	}
	emit(e, n, r) {
		let i = {
			controllerId: this.controllerId,
			layer: e.name,
			state: n.definition.name,
			name: r
		};
		this.listeners.forEach((e) => {
			try {
				e(i);
			} catch (e) {
				i$9.error(`[AnimatorRuntime Error]: 이벤트 리스너 실패 ${r}`, e instanceof Error ? e : String(e));
			}
		});
	}
	evaluateTransitions(e) {
		let t = this.findTransition(e, e.anyTransitions) ?? this.findTransition(e, e.stateTransitions.get(e.current.definition.name));
		return t ? (this.consumeTriggers(t.conditions), this.enterState(e, t.to, t.duration), !0) : !1;
	}
	findTransition(e, t) {
		if (!t) return null;
		for (let n = 0; n < t.length; n++) {
			let r = t[n];
			if ((r.to !== e.current || r.canTransitionToSelf) && !(r.exitTime !== void 0 && e.logicTime < r.exitTime) && this.conditionsMet(r.conditions)) return r;
		}
		return null;
	}
	conditionsMet(e) {
		for (let t = 0; t < e.length; t++) {
			let n = e[t], r = this.parameters.get(n.parameter)?.value, i = n.value ?? 0, a = !1;
			switch (n.operator) {
				case "greater":
					a = typeof r == "number" && r > i;
					break;
				case "less":
					a = typeof r == "number" && r < i;
					break;
				case "equals":
					a = typeof r == "number" && Math.abs(r - i) <= m$8;
					break;
				case "notEquals":
					a = typeof r == "number" && Math.abs(r - i) > m$8;
					break;
				case "true":
				case "trigger":
					a = r === !0;
					break;
				case "false": a = r === !1;
			}
			if (!a) return !1;
		}
		return !0;
	}
	consumeTriggers(e) {
		for (let t = 0; t < e.length; t++) {
			let n = e[t];
			if (n.operator !== "trigger") continue;
			let r = this.parameters.get(n.parameter);
			r && (r.value = !1);
		}
	}
	enterState(e, t, n) {
		e.current = t, e.logicTime = 0, e.override = null, this.isPlayable(e, t) && this.crossFadeTo(e, t, n);
	}
	crossFadeTo(e, t, n) {
		let r = !(n > 0), i = r ? Infinity : 1 / n;
		for (let t = 0; t < e.tracks.length; t++) {
			let n = e.tracks[t];
			n.target = 0, n.fadeRate = i, r && (n.weight = 0);
		}
		let a = this.trackPool.pop() ?? {
			state: t,
			normalizedTime: 0,
			previousNormalizedTime: 0,
			weight: 0,
			target: 1,
			fadeRate: i
		};
		a.state = t, a.normalizedTime = 0, a.previousNormalizedTime = -1e-6, a.weight = r || e.tracks.length === 0 ? 1 : 0, a.target = 1, a.fadeRate = i, e.tracks.push(a), e.outputTrack = a, this.removeSilentTracks(e);
	}
	updateFades(e, t) {
		for (let n = 0; n < e.tracks.length; n++) {
			let r = e.tracks[n];
			if (r.weight === r.target) continue;
			let i = r.fadeRate * t;
			r.weight = r.weight < r.target ? Math.min(r.target, r.weight + i) : Math.max(r.target, r.weight - i);
		}
		this.removeSilentTracks(e);
	}
	removeSilentTracks(e) {
		for (let t = e.tracks.length - 1; t >= 0; t--) {
			let n = e.tracks[t];
			n.target > 0 || n.weight > 0 || (e.tracks.splice(t, 1), this.trackPool.push(n));
		}
	}
	isPlayable(e, t) {
		let n = t.definition.motion;
		if (n.kind === "clip") return this.binding.hasClip(e.index, n.clip);
		for (let t = 0; t < n.children.length; t++) if (this.binding.hasClip(e.index, n.children[t].clip)) return !0;
		return !1;
	}
	getBlendValue(e) {
		let t = this.parameters.get(e.parameter)?.value;
		return typeof t == "number" ? t : 0;
	}
	getBlendNormalization(e, t, n) {
		let r = 0;
		for (let i = 0; i < t.children.length; i++) this.binding.hasClip(e.index, t.children[i].clip) && (r += _$4(t, n, i));
		return r;
	}
	getMotionDuration(e, t) {
		let n = t.definition.motion;
		if (n.kind === "clip") {
			if (!this.binding.hasClip(e.index, n.clip)) return p$7;
			let t = this.binding.getClipDuration(e.index, n.clip);
			return t > 0 ? t : p$7;
		}
		let r = this.getBlendValue(n), i = this.getBlendNormalization(e, n, r);
		if (i <= 0) return p$7;
		let a = 0;
		for (let t = 0; t < n.children.length; t++) {
			let o = n.children[t];
			this.binding.hasClip(e.index, o.clip) && (a += _$4(n, r, t) / i * this.binding.getClipDuration(e.index, o.clip));
		}
		return a > 0 ? a : p$7;
	}
	clipTime(e, t, n) {
		let r = this.binding.getClipDuration(e.index, n);
		return r > 0 ? (t.state.loop ? t.normalizedTime - Math.floor(t.normalizedTime) : Math.min(1, Math.max(0, t.normalizedTime))) * r : 0;
	}
	apply() {
		this.binding.beginFrame();
		for (let e = 0; e < this.layers.length; e++) {
			let t = this.layers[e];
			if (!(t.weight <= 0)) for (let e = 0; e < t.tracks.length; e++) {
				let n = t.tracks[e];
				n.weight <= 0 || this.writeTrack(t, n);
			}
		}
		this.binding.endFrame();
	}
	writeTrack(e, t) {
		let n = t.state.definition.motion;
		if (n.kind === "clip") {
			if (!this.binding.hasClip(e.index, n.clip)) return;
			this.binding.writeClip(e.index, n.clip, this.clipTime(e, t, n.clip), t.weight, e.weight);
			return;
		}
		let r = this.getBlendValue(n), i = this.getBlendNormalization(e, n, r);
		if (!(i <= 0)) for (let a = 0; a < n.children.length; a++) {
			let o = n.children[a];
			if (!this.binding.hasClip(e.index, o.clip)) continue;
			let s = _$4(n, r, a) / i * t.weight;
			s <= 0 || this.binding.writeClip(e.index, o.clip, this.clipTime(e, t, o.clip), s, e.weight);
		}
	}
	computeDominantClip() {
		let e = this.layers[0];
		if (!e) return "";
		let t = "", n = 0;
		for (let r = 0; r < e.tracks.length; r++) {
			let i = e.tracks[r], a = i.state.definition.motion;
			if (a.kind === "clip") {
				i.weight > n && this.binding.hasClip(0, a.clip) && (t = a.clip, n = i.weight);
				continue;
			}
			let o = this.getBlendValue(a), s = this.getBlendNormalization(e, a, o);
			if (!(s <= 0)) for (let e = 0; e < a.children.length; e++) {
				let r = a.children[e];
				if (!this.binding.hasClip(0, r.clip)) continue;
				let c = _$4(a, o, e) / s * i.weight;
				c > n && (t = r.clip, n = c);
			}
		}
		return t;
	}
	refreshBindings() {
		this.layers.forEach((e) => {
			e.tracks.length === 0 && this.isPlayable(e, e.current) && this.crossFadeTo(e, e.current, 0);
		}), this.dominantClip = this.computeDominantClip();
	}
	dispose() {
		this.disposed || (this.disposed = !0, this.listeners.clear(), this.binding.dispose());
	}
})();
var y$7 = (() => .999)();
var b$6 = (() => 1)();
function x$6(e, t) {
	let n = t.mask;
	if (!n) return null;
	let r = new Set();
	return n.bones.forEach((t) => {
		r.add(t), n.includeDescendants && e.getObjectByName(t)?.traverse((e) => {
			e.name && r.add(e.name);
		});
	}), r;
}
function S$6(e, t) {
	if (!t) return e.clone();
	let r = e.tracks.filter((e) => {
		let r = e.name.slice(0, e.name.lastIndexOf("."));
		return r !== void 0 && t.has(r);
	});
	return new n$4.AnimationClip(e.name, e.duration, r.map((e) => e.clone()));
}
function C$4(e) {
	let t = Math.min(y$7, Math.max(0, e));
	return t * b$6 / (1 - t);
}
var w$6 = (() => class {
	constructor(e, t) {
		this.resolvedEntries = [], this.frame = 0, this.resolve = e, this.layers = t, this.entries = t.map(() => new Map()), this.maskNames = t.map(() => void 0);
	}
	hasClip(e, t) {
		return this.getEntry(e, t) !== null;
	}
	getClipDuration(e, t) {
		return this.getEntry(e, t)?.action.getClip().duration ?? 0;
	}
	beginFrame() {
		this.frame++;
	}
	writeClip(e, t, n, r, i) {
		let a = this.getEntry(e, t);
		if (!a) return;
		let o = this.layers[e]?.blending === "additive", s = e === 0 || o ? i : C$4(i);
		a.frame !== this.frame && (a.frame = this.frame, a.weight = 0, a.bestClipWeight = -1), a.weight += r * s, r > a.bestClipWeight && (a.bestClipWeight = r, a.time = n);
	}
	endFrame() {
		for (let e = 0; e < this.resolvedEntries.length; e++) {
			let t = this.resolvedEntries[e];
			if (t.frame === this.frame && t.weight > 0) {
				this.applyEntry(t);
				continue;
			}
			t.active &&= (t.action.stop(), !1);
		}
	}
	applyEntry(e) {
		let t = e.action;
		(!e.active || !t.isScheduled()) && (t.enabled = !0, t.play(), e.active = !0), t.setEffectiveTimeScale(0), t.time = e.time, t.setEffectiveWeight(e.weight);
	}
	getEntry(e, t) {
		let n = this.entries[e];
		if (!n) return null;
		let r = n.get(t);
		if (r !== void 0) return r;
		let i = this.createEntry(e, t);
		return n.set(t, i), i && this.resolvedEntries.push(i), i;
	}
	createEntry(e, t) {
		let r = this.resolve(t);
		if (!r) return null;
		if (e === 0) return {
			action: r,
			owned: !1,
			frame: -1,
			weight: 0,
			bestClipWeight: -1,
			time: 0,
			active: !1
		};
		let i = this.layers[e];
		if (!i) return null;
		let a = r.getRoot(), o = this.maskNames[e];
		o === void 0 && (o = x$6(a, i), this.maskNames[e] = o);
		let s = S$6(r.getClip(), o), c = i.blending === "additive";
		if (c && s.tracks.length) for (const track of s.tracks) {
			const size = track.values.length / track.times.length;
			for (let j = track.values.length - 1; j >= 0; j--) track.values[j] -= track.values[j % size];
		}
		let l = r.getMixer().clipAction(s, a);
		return l.blendMode = c ? 1 : 0, {
			action: l,
			owned: !0,
			frame: -1,
			weight: 0,
			bestClipWeight: -1,
			time: 0,
			active: !1
		};
	}
	invalidate() {
		this.resolvedEntries.forEach((e) => {
			let t = e.action;
			if (e.owned) {
				t.stop();
				let e = t.getMixer();
				e.uncacheAction(t.getClip(), t.getRoot()), e.uncacheClip(t.getClip());
				return;
			}
			e.active && t.stop(), t.setEffectiveTimeScale(1), t.setEffectiveWeight(1);
		}), this.resolvedEntries.length = 0, this.entries.forEach((e) => e.clear()), this.maskNames.fill(void 0);
	}
	dispose() {
		this.invalidate();
	}
})();
var T$7 = (() => class extends u$6 {
	constructor(e = "default") {
		super({
			currentAnimation: "idle",
			animationMixer: null,
			actions: new Map(),
			isPlaying: !1,
			currentWeight: 1,
			blendDuration: .3,
			lastUpdate: Date.now()
		}, {
			activeAnimations: 0,
			totalActions: 0,
			currentWeight: 1,
			mixerTime: 0,
			lastUpdate: 0,
			blendProgress: 0,
			frameTime: 0
		}), this.animationNames = null, this.animator = null, this.animatorBinding = null, this.animatorDefinition = null, this.animatorUnsubscribe = null, this.animatorLeases = [], this.animatorListeners = new Set(), this.nextLeaseId = 1, this.legacyContext = {
			deltaTime: 0,
			totalTime: 0,
			frameCount: 0
		}, this.forwardAnimatorEvent = (e) => {
			this.animatorListeners.forEach((t) => t(e));
		}, this.callbacks = new Set(), this.systemType = e;
	}
	getSystemType() {
		return this.systemType;
	}
	subscribe(e) {
		return this.callbacks.add(e), () => this.callbacks.delete(e);
	}
	notifyCallbacks() {
		this.callbacks.forEach((e) => e(this.getMetrics()));
	}
	initializeMixer(e) {
		this.state.animationMixer = new n$4.AnimationMixer(e);
	}
	addAnimation(e, t) {
		if (!this.state.animationMixer) return;
		let n = this.state.animationMixer.clipAction(t);
		this.registerAction(e, n);
	}
	registerAction(e, t) {
		let n = this.state.actions.get(e);
		n && n !== t && n.stop(), n || (this.animationNames = null), this.state.actions.set(e, t), n !== t && this.handleActionsChanged(), this.updateMetrics(0), this.notifyCallbacks();
	}
	unregisterAction(e, t) {
		this.state.actions.get(e) === t && (t.stop(), this.state.actions.delete(e), this.animationNames = null, this.handleActionsChanged(), this.state.currentAnimation === e && (this.state.currentAnimation = "idle"), this.updateMetrics(0), this.state.isPlaying = this.metrics.activeAnimations > 0, this.notifyCallbacks());
	}
	acquireAnimator(e) {
		let t = d$6(e);
		if (!t.valid) {
			let n = t.issues[0];
			throw Error(`[AnimationSystem Error]: 잘못된 애니메이터 ${e.id} (${n?.path}: ${n?.message})`);
		}
		let n = { id: this.nextLeaseId++ };
		this.animatorLeases.push({
			lease: n,
			definition: e
		});
		try {
			this.rebuildAnimator();
		} catch (e) {
			throw this.animatorLeases.pop(), e;
		}
		return n;
	}
	releaseAnimator(e) {
		let t = this.animatorLeases.findIndex((t) => t.lease === e);
		t < 0 || (this.animatorLeases.splice(t, 1), this.rebuildAnimator(), this.notifyCallbacks());
	}
	isAnimatorOwner(e) {
		return this.animatorLeases[0]?.lease === e;
	}
	getAnimator() {
		return this.animator;
	}
	onAnimatorEvent(e) {
		return this.animatorListeners.add(e), () => {
			this.animatorListeners.delete(e);
		};
	}
	rebuildAnimator() {
		let e = this.animatorLeases[0];
		if (!e) {
			this.teardownAnimator();
			return;
		}
		if (this.animator && e.definition === this.animatorDefinition) return;
		this.teardownAnimator();
		let t = new w$6((e) => this.resolveAction(e), e.definition.layers), n = new v$6(e.definition, t);
		this.animator = n, this.animatorBinding = t, this.animatorDefinition = e.definition, this.animatorUnsubscribe = n.onEvent(this.forwardAnimatorEvent), this.syncAnimatorState();
	}
	teardownAnimator() {
		this.animatorUnsubscribe?.(), this.animatorUnsubscribe = null, this.animator?.dispose(), this.animator = null, this.animatorBinding = null, this.animatorDefinition = null;
	}
	resolveAction(e) {
		let t = this.state.actions.get(e);
		if (t) return t;
		let n = e.toLowerCase();
		for (let [e, t] of this.state.actions) if (e.toLowerCase() === n) return t;
		return null;
	}
	handleActionsChanged() {
		this.animator && this.animatorBinding && (this.animatorBinding.invalidate(), this.animator.refreshBindings(), this.syncAnimatorState());
	}
	syncAnimatorState() {
		let e = this.animator;
		if (!e) return;
		let t = e.getDominantClip();
		t && (this.state.currentAnimation = t), this.state.isPlaying = e.isEnabled() && t !== "";
	}
	playAnimation(e, t = this.state.blendDuration) {
		if (this.animator) {
			if (!this.animator.play(e, t)) return;
			this.animator.setEnabled(!0), this.state.currentAnimation = e, this.state.isPlaying = !0, this.updateMetrics(0), this.notifyCallbacks();
			return;
		}
		let n = this.state.actions.get(e);
		if (!n) return;
		let r = this.state.actions.get(this.state.currentAnimation);
		r && r !== n && r.fadeOut(t), n.reset().fadeIn(t).play(), this.state.currentAnimation = e, this.state.isPlaying = !0, this.updateMetrics(0), this.notifyCallbacks();
	}
	stopAnimation() {
		if (this.animator) {
			this.animator.setEnabled(!1), this.state.isPlaying = !1, this.state.currentAnimation = "idle", this.updateMetrics(0), this.notifyCallbacks();
			return;
		}
		this.state.actions.forEach((e) => e.stop()), this.state.isPlaying = !1, this.state.currentAnimation = "idle", this.updateMetrics(0), this.notifyCallbacks();
	}
	setWeight(e) {
		if (this.animator) {
			this.animator.setLayerWeight(0, e), this.state.currentWeight = this.animator.getLayerWeight(0), this.updateMetrics(0), this.notifyCallbacks();
			return;
		}
		let t = this.state.actions.get(this.state.currentAnimation);
		t && (t.weight = e, this.state.currentWeight = e, this.updateMetrics(0), this.notifyCallbacks());
	}
	setTimeScale(e) {
		if (this.animator) {
			this.animator.setSpeed(e), this.notifyCallbacks();
			return;
		}
		let t = this.state.actions.get(this.state.currentAnimation);
		t && (t.timeScale = e, this.notifyCallbacks());
	}
	performUpdate(e) {
		this.state.animationMixer && (this.state.animationMixer.update(e.deltaTime / 1e3), this.metrics.mixerTime += e.deltaTime / 1e3);
	}
	createUpdateArgs(e) {
		return e;
	}
	updateAnimation(e, t) {
		if (this.animator) {
			if (t && !this.isAnimatorOwner(t) || !this.animator.update(e)) return;
			this.syncAnimatorState(), this.updateMetrics(0), this.notifyCallbacks();
			return;
		}
		this.legacyContext.deltaTime = e * 1e3, super.update(this.legacyContext), this.state.isPlaying = this.metrics.activeAnimations > 0, this.callbacks.size > 0 && this.notifyCallbacks();
	}
	getCurrentAnimation() {
		return this.state.currentAnimation;
	}
	getAnimationList() {
		return this.animationNames ??= Array.from(this.state.actions.keys()), this.animationNames;
	}
	getMetrics() {
		return this.metrics;
	}
	getState() {
		return this.state;
	}
	updateMetrics(e) {
		this.metrics.frameTime = e;
		let t = 0;
		for (let e of this.state.actions.values()) e.isRunning() && t++;
		this.metrics.activeAnimations = t, this.metrics.totalActions = this.state.actions.size, this.metrics.currentWeight = this.state.currentWeight, this.metrics.lastUpdate = Date.now();
	}
	clearActions() {
		this.animationNames = null, this.state.actions.forEach((e) => {
			e.isRunning() && e.stop();
		}), this.state.actions.clear(), this.handleActionsChanged(), this.state.currentAnimation = "idle", this.state.isPlaying = !1, this.updateMetrics(0), this.notifyCallbacks();
	}
	onDispose() {
		this.teardownAnimator(), this.animatorLeases.length = 0, this.animatorListeners.clear(), this.animationNames = null, this.state.animationMixer && (this.state.animationMixer.stopAllAction(), this.state.animationMixer = null), this.state.actions.clear(), this.callbacks.clear();
	}
})();
var r$5 = (() => ((e) => e))();
function i$6(e) {
	let t, i = () => t ??= e();
	function a(e = r$5) {
		return useStore(i(), e);
	}
	return Object.assign(a, {
		getState: () => i().getState(),
		getInitialState: () => i().getInitialState(),
		setState: (...e) => Reflect.apply(i().setState, void 0, e),
		subscribe: (...e) => Reflect.apply(i().subscribe, void 0, e)
	});
}
function a$5(a, o, s) {
	let c = i$6(() => (t$8() || i$9.warn(`[${a}] No runtime owns this store here, so the legacy global store was created. Legacy stores are removed in 2.0: render under GaesupRuntimeProvider or use the runtime's store.`), o())), l = () => s() ?? d;
	function u(e = r$5) {
		return useStore(l(), e);
	}
	let d = Object.assign(u, c);
	return {
		useStore: d,
		useStoreApi: l
	};
}
var e$7 = (() => Math.random().toString(36).slice(2, 10))();
var t$7 = (() => 0)();
function n$3(n) {
	let r = globalThis.crypto?.randomUUID?.() ?? `${e$7}-${Date.now().toString(36)}-${(++t$7).toString(36)}`;
	return n ? `${n}-${r}` : r;
}
var f$8 = (() => ({
	X_DISTANCE: 15,
	Y_DISTANCE: 8,
	Z_DISTANCE: 15,
	FIRST_PERSON_EYE_HEIGHT: 2,
	FIRST_PERSON_FORWARD: .45,
	ZOOM: 1,
	ENABLE_ZOOM: !0,
	ZOOM_SPEED: .001,
	MIN_ZOOM: .45,
	MAX_ZOOM: 2.4,
	FOCUS: !1,
	ENABLE_COLLISION: !0,
	COLLISION_MARGIN: .1,
	COLLISION_FADE_OPACITY: .3,
	SMOOTHING: {
		POSITION: .08,
		ROTATION: .1,
		FOV: .1
	},
	FOV: 75
}))();
var p$6 = (() => ((e) => ({
	cameraOption: {
		xDistance: f$8.X_DISTANCE,
		yDistance: f$8.Y_DISTANCE,
		zDistance: f$8.Z_DISTANCE,
		zoom: f$8.ZOOM,
		enableZoom: f$8.ENABLE_ZOOM,
		zoomSpeed: f$8.ZOOM_SPEED,
		minZoom: f$8.MIN_ZOOM,
		maxZoom: f$8.MAX_ZOOM,
		focus: f$8.FOCUS,
		enableCollision: f$8.ENABLE_COLLISION,
		collisionMargin: f$8.COLLISION_MARGIN,
		smoothing: {
			position: f$8.SMOOTHING.POSITION,
			rotation: f$8.SMOOTHING.ROTATION,
			fov: f$8.SMOOTHING.FOV
		},
		fov: f$8.FOV
	},
	setCameraOption: (t) => e((e) => ({ cameraOption: {
		...e.cameraOption,
		...t
	} })),
	replaceCameraOption: (t) => e(() => ({ cameraOption: t }))
})))();
var ne$1 = (() => ({
	characterUrl: "",
	vehicleUrl: "",
	airplaneUrl: "",
	ridingUrl: ""
}))();
var re$2 = (() => ((e) => ({
	urls: ne$1,
	setUrls: (t) => e((e) => ({ urls: {
		...e.urls,
		...t
	} }))
})))();
var m$7 = (() => ({
	type: "character",
	controller: "keyboard",
	control: "thirdPerson"
}))();
var h$6 = (() => ({ lerp: {
	cameraTurn: 1,
	cameraPosition: 1
} }))();
var ie$2 = (() => ((e) => ({
	mode: m$7,
	controllerOptions: h$6,
	setMode: (t) => e((e) => ({ mode: {
		...e.mode,
		...t
	} })),
	setControllerOptions: (t) => e((e) => ({ controllerOptions: {
		...e.controllerOptions,
		...t
	} })),
	resetMode: () => e(() => ({
		mode: m$7,
		controllerOptions: h$6
	}))
})))();
var ae$2 = (() => ((e) => ({
	sizes: {},
	setSizes: (t) => e((e) => ({ sizes: t(e.sizes) }))
})))();
function oe$1(e, t) {
	if (e === t) return !0;
	if (!e || !t || typeof e != "object" || typeof t != "object") return !1;
	let n = Object.entries(e), r = t;
	return n.length === Object.keys(r).length && n.every(([e, t]) => r[e] === t);
}
var g$6 = (() => ((e) => ({
	rideable: {},
	setRideable: (t, n) => e((e) => {
		let r = e.rideable[t], i = {
			...r ?? { objectkey: t },
			...n,
			objectkey: t
		};
		return r && oe$1(r, i) ? e : { rideable: {
			...e.rideable,
			[t]: i
		} };
	}),
	removeRideable: (t) => e((e) => {
		let n = { ...e.rideable };
		return delete n[t], { rideable: n };
	})
})))();
function se$1(e, t) {
	return e.calls === t.calls && e.renderInvocations === t.renderInvocations && e.counterScope === t.counterScope && e.triangles === t.triangles && e.points === t.points && e.lines === t.lines;
}
function ce(e, t) {
	return e.geometries === t.geometries && e.textures === t.textures && e.programs === t.programs && e.allocatedBytesEstimate === t.allocatedBytesEstimate;
}
var le = (() => ({
	render: {
		calls: 0,
		triangles: 0,
		points: 0,
		lines: 0
	},
	engine: {
		geometries: 0,
		textures: 0,
		programs: 0
	}
}))();
var ue$1 = (() => ((e) => ({
	performance: le,
	setPerformance: (t) => e((e) => se$1(e.performance.render, t.render) && ce(e.performance.engine, t.engine) ? e : { performance: t }),
	shadow: null,
	setShadow: (t) => e({ shadow: t }),
	resolution: null,
	setResolution: (t) => e({ resolution: t }),
	gpuMs: null,
	setGpuMs: (t) => e({ gpuMs: t }),
	cpuBound: !1,
	setCpuBound: (t) => e({ cpuBound: t }),
	framePhases: null,
	setFramePhases: (t) => e({ framePhases: t }),
	performanceSamplers: 0,
	retainPerformanceSampling: () => {
		e((e) => ({ performanceSamplers: e.performanceSamplers + 1 }));
		let t = !1;
		return () => {
			t || (t = !0, e((e) => ({ performanceSamplers: Math.max(0, e.performanceSamplers - 1) })));
		};
	}
})))();
var _$3 = (() => (() => ({
	walkSpeed: 10,
	runSpeed: 20,
	jumpSpeed: 15,
	jumpGravityScale: 2.4,
	normalGravityScale: 1,
	airDamping: .1,
	stopDamping: 2,
	turnSpeed: void 0,
	maxSpeed: 10,
	accelRatio: 2,
	brakeRatio: 5,
	wheelOffset: void 0,
	gravityScale: .3,
	angleDelta: new Vector3(.02, .02, .02),
	maxAngle: new Vector3(Math.PI / 6, Math.PI, Math.PI / 6),
	buoyancy: void 0,
	linearDamping: .9,
	navigationAgentRadius: void 0
})))();
var de$1 = (() => ((e) => ({
	physics: _$3(),
	setPhysics: (t) => e((e) => ({ physics: {
		...e.physics,
		...t
	} })),
	resetPhysics: () => e({ physics: _$3() })
})))();
var v$5 = (() => ({
	character: {
		current: "idle",
		default: "idle",
		store: {}
	},
	vehicle: {
		current: "idle",
		default: "idle",
		store: {}
	},
	airplane: {
		current: "idle",
		default: "idle",
		store: {}
	}
}))();
var y$6 = (() => ((e) => ({
	animationState: v$5,
	setAnimation: (t, n) => {
		e((e) => ({ animationState: {
			...e.animationState,
			[t]: {
				...e.animationState[t],
				current: n
			}
		} }));
	},
	resetAnimations: () => e(() => ({ animationState: v$5 })),
	setAnimationAction: (t, n, r) => e((e) => ({ animationState: {
		...e.animationState,
		[t]: {
			...e.animationState[t],
			store: {
				...e.animationState[t].store,
				[n]: r
			}
		}
	} }))
})))();
function b$5(e, t) {
	try {
		e(t);
	} catch (e) {
		i$9.error("[InteractionInputBackend] Subscriber failed", e instanceof Error ? e : String(e));
	}
}
function fe$1(e = {}) {
	return {
		forward: !1,
		backward: !1,
		leftward: !1,
		rightward: !1,
		shift: !1,
		space: !1,
		keyZ: !1,
		keyR: !1,
		keyF: !1,
		keyE: !1,
		escape: !1,
		...e
	};
}
function pe$2(e = {}) {
	return {
		target: e.target?.clone?.() ?? new n$4.Vector3(),
		angle: e.angle ?? 0,
		isActive: e.isActive ?? !1,
		shouldRun: e.shouldRun ?? !1,
		isLookAround: e.isLookAround ?? !1,
		buttons: {
			left: !1,
			right: !1,
			middle: !1,
			...e.buttons
		},
		wheel: e.wheel ?? 0,
		position: e.position?.clone?.() ?? new n$4.Vector2()
	};
}
function me(e = {}) {
	return {
		connected: e.connected ?? !1,
		leftStick: e.leftStick?.clone?.() ?? new n$4.Vector2(),
		rightStick: e.rightStick?.clone?.() ?? new n$4.Vector2(),
		triggers: {
			left: 0,
			right: 0,
			...e.triggers
		},
		buttons: { ...e.buttons },
		vibration: {
			weak: 0,
			strong: 0,
			...e.vibration
		}
	};
}
function he$1(e = {}) {
	return {
		touches: e.touches?.map((e) => ({
			id: e.id,
			position: e.position.clone(),
			force: e.force
		})) ?? [],
		gestures: {
			pinch: 1,
			rotation: 0,
			pan: new n$4.Vector2(),
			...e.gestures,
			...e.gestures?.pan ? { pan: e.gestures.pan.clone() } : {}
		}
	};
}
function ge$1(e, t) {
	let { buttons: n, target: r, position: i, ...a } = t;
	Object.assign(e, a), r && e.target.copy(r), i && e.position.copy(i), n && Object.assign(e.buttons, n);
}
function _e$2(e, t) {
	let { leftStick: n, rightStick: r, triggers: i, vibration: a, buttons: o, ...s } = t;
	Object.assign(e, s), n && e.leftStick.copy(n), r && e.rightStick.copy(r), i && Object.assign(e.triggers, i), a && Object.assign(e.vibration, a), o && Object.assign(e.buttons, o);
}
function ve$2(e, t) {
	let { touches: n, gestures: r } = t;
	if (n && (e.touches = n.map((e) => ({
		id: e.id,
		position: e.position.clone(),
		force: e.force
	}))), r) {
		let { pan: t, ...n } = r;
		Object.assign(e.gestures, n), t && e.gestures.pan.copy(t);
	}
}
function x$5(e = {}) {
	let t = new Set(), n = {
		keyboard: fe$1(e.keyboard),
		mouse: pe$2(e.mouse),
		gamepad: me(e.gamepad),
		touch: he$1(e.touch)
	}, r = () => n, i = () => {
		let e = r();
		t.forEach((t) => t(e));
	};
	return {
		getKeyboard: () => n.keyboard,
		getMouse: () => n.mouse,
		getGamepad: () => n.gamepad,
		getTouch: () => n.touch,
		updateKeyboard: (e) => {
			Object.assign(n.keyboard, e), i();
		},
		updateMouse: (e) => {
			ge$1(n.mouse, e), i();
		},
		updateGamepad: (e) => {
			_e$2(n.gamepad, e), i();
		},
		updateTouch: (e) => {
			ve$2(n.touch, e), i();
		},
		subscribe: (e) => (t.add(e), e(r()), () => {
			t.delete(e);
		})
	};
}
function ye$1() {
	return {
		forward: !1,
		backward: !1,
		leftward: !1,
		rightward: !1,
		shift: !1,
		space: !1,
		keyZ: !1,
		keyR: !1,
		keyF: !1,
		keyE: !1,
		escape: !1
	};
}
function be$2() {
	return {
		target: new n$4.Vector3(),
		angle: 0,
		isActive: !1,
		shouldRun: !1,
		isLookAround: !1,
		buttons: {
			left: !1,
			right: !1,
			middle: !1
		},
		wheel: 0,
		position: new n$4.Vector2()
	};
}
function xe$2() {
	return {
		connected: !1,
		leftStick: new n$4.Vector2(),
		rightStick: new n$4.Vector2(),
		triggers: {
			left: 0,
			right: 0
		},
		buttons: {},
		vibration: {
			weak: 0,
			strong: 0
		}
	};
}
function Se$2() {
	return {
		touches: [],
		gestures: {
			pinch: 1,
			rotation: 0,
			pan: new n$4.Vector2()
		}
	};
}
function S$5() {
	return {
		keyboard: ye$1(),
		mouse: be$2(),
		gamepad: xe$2(),
		touch: Se$2(),
		lastUpdate: 0,
		isActive: !0
	};
}
function C$3() {
	return {
		inputLatency: 0,
		frameTime: 0,
		eventCount: 0,
		activeInputs: [],
		performanceScore: 100,
		lastUpdate: 0
	};
}
function w$5() {
	return {
		sensitivity: {
			mouse: 1,
			gamepad: 1,
			touch: 1
		},
		deadzone: {
			gamepad: .1,
			touch: .05
		},
		smoothing: {
			mouse: .1,
			gamepad: .2
		},
		invertY: !1,
		enableVibration: !0
	};
}
function T$6(e, t) {
	for (let t of Reflect.ownKeys(e)) if (!Reflect.deleteProperty(e, t)) throw Error(`Failed to delete reset property: ${String(t)}`);
	if (!Reflect.setPrototypeOf(e, Object.getPrototypeOf(t))) throw Error("Failed to restore reset prototype");
	for (let n of Reflect.ownKeys(t)) {
		let r = Object.getOwnPropertyDescriptor(t, n);
		if (!r || !Reflect.defineProperty(e, n, r)) throw Error(`Failed to define reset property: ${String(n)}`);
	}
}
function Ce$1(e) {
	if (!Reflect.setPrototypeOf(e, Array.prototype)) throw Error("Failed to restore activeInputs prototype");
	for (let t of Reflect.ownKeys(e)) if (t !== "length" && !Reflect.deleteProperty(e, t)) throw Error(`Failed to delete activeInputs property: ${String(t)}`);
	if (!Reflect.defineProperty(e, "length", {
		configurable: !1,
		enumerable: !1,
		value: 0,
		writable: !0
	})) throw Error("Failed to reset activeInputs length");
}
function we$2(e) {
	for (let t of Reflect.ownKeys(e)) if (Object.getOwnPropertyDescriptor(e, t)?.configurable === !1) return t;
	return null;
}
var Te$1 = (() => [
	"forward",
	"backward",
	"leftward",
	"rightward",
	"shift",
	"space",
	"keyZ",
	"keyR",
	"keyF",
	"keyE",
	"escape"
])();
var Ee$2 = (() => [
	"left",
	"right",
	"middle"
])();
var E$6 = (() => class t extends u$6 {
	static {
		this.instance = null;
	}
	constructor() {
		super(S$5(), C$3()), this.isResetting = !1, this.config = w$5(), this.eventCallbacks = new Map();
	}
	static getInstance() {
		return t.instance ||= new t(), t.instance;
	}
	performUpdate(e) {}
	createUpdateArgs(e) {
		return this.createDefaultUpdateArgs(e);
	}
	getKeyboardRef() {
		return this.state.keyboard;
	}
	getMouseRef() {
		return this.state.mouse;
	}
	updateKeyboard(e) {
		Object.assign(this.state.keyboard, e), this.updateMetrics(0), this.emitChange("keyboard", e);
	}
	updateMouse(e) {
		Object.assign(this.state.mouse, e), this.updateMetrics(0), this.emitChange("mouse", e);
	}
	updateGamepad(e) {
		Object.assign(this.state.gamepad, e), this.updateMetrics(0), this.emitChange("gamepad", e);
	}
	updateTouch(e) {
		Object.assign(this.state.touch, e), this.updateMetrics(0), this.emitChange("touch", e);
	}
	emitChange(e, t) {
		let r = this.eventCallbacks.get(e);
		if (r && r.length !== 0) for (let e of r) try {
			e(t);
		} catch (e) {
			i$9.error("[InteractionSystem] Change callback failed", e instanceof Error ? e : String(e));
		}
	}
	emitReset() {
		let e = this.eventCallbacks.get("reset");
		if (!e || e.length === 0) return;
		let t = e.slice();
		for (let e of t) try {
			e({});
		} catch (e) {
			i$9.error("[InteractionSystem] Reset callback failed", e instanceof Error ? e : String(e));
		}
	}
	dispatchInput(e) {
		this.updateMouse(e);
	}
	setConfig(e) {
		Object.assign(this.config, e);
	}
	getConfig() {
		return { ...this.config };
	}
	addEventListener(e, t) {
		this.eventCallbacks.has(e) || this.eventCallbacks.set(e, []), this.eventCallbacks.get(e).push(t);
	}
	removeEventListener(e, t) {
		let n = this.eventCallbacks.get(e);
		if (n) {
			let e = n.indexOf(t);
			e > -1 && n.splice(e, 1);
		}
	}
	updateMetrics(e) {
		super.updateMetrics(e), this.metrics.eventCount++, this.collectActiveInputs(this.metrics.activeInputs);
	}
	collectActiveInputs(e) {
		e.length = 0;
		for (let t of Te$1) this.state.keyboard[t] && e.push(`keyboard:${t}`);
		for (let t of Ee$2) this.state.mouse.buttons[t] && e.push(`mouse:${t}`);
		this.state.gamepad.connected && e.push("gamepad:connected");
		let t = this.state.touch.touches.length;
		t > 0 && e.push(`touch:${t}`);
	}
	reset() {
		if (this.isResetting) return;
		let e = this.canResetRawState(), t = this.canResetActiveInputs();
		if (e && t) {
			this.isResetting = !0;
			try {
				super.reset();
			} finally {
				this.isResetting = !1;
			}
		}
	}
	onReset() {
		super.onReset();
		let e = this.state.keyboard, t = this.state.mouse, n = this.state.gamepad, r = this.state.touch, i = this.metrics.activeInputs, a = S$5(), o = C$3();
		T$6(e, a.keyboard), T$6(t, a.mouse), T$6(n, a.gamepad), T$6(r, a.touch), a.keyboard = e, a.mouse = t, a.gamepad = n, a.touch = r, T$6(this.state, a), Ce$1(i), o.activeInputs = i, T$6(this.metrics, o), this.config = w$5(), this.emitReset();
	}
	canResetRawState() {
		let e = this.canReplaceRawState("keyboard", this.state.keyboard), t = this.canReplaceRawState("mouse", this.state.mouse), n = this.canReplaceRawState("gamepad", this.state.gamepad), r = this.canReplaceRawState("touch", this.state.touch);
		return e && t && n && r;
	}
	canReplaceRawState(e, t) {
		let r = !0;
		Object.isExtensible(t) || (i$9.error(`[InteractionSystem] Reset skipped: ${e} is not extensible`), r = !1);
		let i = we$2(t);
		return i !== null && (i$9.error(`[InteractionSystem] Reset skipped: ${e} has a non-configurable property`, i), r = !1), r;
	}
	canResetActiveInputs() {
		let e = this.metrics.activeInputs, t = !0;
		Object.isExtensible(e) || (i$9.error("[InteractionSystem] Reset skipped: activeInputs is not extensible"), t = !1), Object.getOwnPropertyDescriptor(e, "length")?.writable !== !0 && (i$9.error("[InteractionSystem] Reset skipped: activeInputs length is not writable"), t = !1);
		for (let r of Reflect.ownKeys(e)) r !== "length" && Object.getOwnPropertyDescriptor(e, r)?.configurable === !1 && (i$9.error("[InteractionSystem] Reset skipped: activeInputs has a non-configurable property", r), t = !1);
		return t;
	}
	onDispose() {
		super.onDispose(), this.eventCallbacks.clear(), t.instance = null;
	}
})();
var D$6 = (() => (() => E$6.getInstance()))();
function O$9() {
	return D$6();
}
function k$4(e) {
	let t = () => {
		let t = e.getState();
		return {
			keyboard: e.getKeyboardRef(),
			mouse: e.getMouseRef(),
			gamepad: t.gamepad,
			touch: t.touch
		};
	};
	return {
		getKeyboard: () => e.getKeyboardRef(),
		getMouse: () => e.getMouseRef(),
		getGamepad: () => e.getState().gamepad,
		getTouch: () => e.getState().touch,
		updateKeyboard: (t) => e.updateKeyboard(t),
		updateMouse: (t) => e.updateMouse(t),
		updateGamepad: (t) => e.updateGamepad(t),
		updateTouch: (t) => e.updateTouch(t),
		subscribe: (n) => {
			let r = () => b$5(n, t());
			return e.addEventListener("keyboard", r), e.addEventListener("mouse", r), e.addEventListener("gamepad", r), e.addEventListener("touch", r), e.addEventListener("reset", r), r(), () => {
				e.removeEventListener("keyboard", r), e.removeEventListener("mouse", r), e.removeEventListener("gamepad", r), e.removeEventListener("touch", r), e.removeEventListener("reset", r);
			};
		}
	};
}
var A$2 = (() => new class {
	constructor() {
		this.system = null, this.backend = null, this.unsubscribeFromBackend = null, this.listeners = new Map(), this.listenerGeneration = 0, this.isBindingBackend = !1;
	}
	invalidate() {
		this.unsubscribeFromBackend?.(), this.unsubscribeFromBackend = null, this.backend = null, this.system = null;
	}
	getKeyboard() {
		return this.resolveBackend().getKeyboard();
	}
	getMouse() {
		return this.resolveBackend().getMouse();
	}
	getGamepad() {
		return this.resolveBackend().getGamepad?.() ?? this.resolveDefaultGamepad();
	}
	getTouch() {
		return this.resolveBackend().getTouch?.() ?? this.resolveDefaultTouch();
	}
	updateKeyboard(e) {
		this.resolveSubscribedBackend().updateKeyboard(e);
	}
	updateMouse(e) {
		this.resolveSubscribedBackend().updateMouse(e);
	}
	updateGamepad(e) {
		this.resolveSubscribedBackend().updateGamepad?.(e);
	}
	updateTouch(e) {
		this.resolveSubscribedBackend().updateTouch?.(e);
	}
	subscribe(e) {
		let t = this.listeners.get(e);
		if (t !== void 0) return this.createListenerCleanup(e, t);
		let n = ++this.listenerGeneration;
		return this.listeners.set(e, n), this.ensureSubscription() || b$5(e, this.snapshot()), this.createListenerCleanup(e, n);
	}
	resolveBackend() {
		let e = O$9();
		return (this.system !== e || !this.backend) && (this.unsubscribeFromBackend?.(), this.unsubscribeFromBackend = null, this.system = e, this.backend = k$4(e)), this.backend;
	}
	resolveSubscribedBackend() {
		let e = this.resolveBackend();
		return this.listeners.size > 0 && this.bindBackend(e), e;
	}
	ensureSubscription() {
		let e = this.resolveBackend();
		return this.bindBackend(e);
	}
	bindBackend(e) {
		if (this.unsubscribeFromBackend || this.isBindingBackend || !e.subscribe) return !1;
		this.isBindingBackend = !0;
		try {
			let t = e.subscribe((e) => {
				this.notifyListeners(e);
			});
			return this.listeners.size === 0 ? t() : this.unsubscribeFromBackend = t, !0;
		} catch (e) {
			return i$9.error("[InteractionInputBackend] Failed to bind backend subscriber", e instanceof Error ? e : String(e)), !1;
		} finally {
			this.isBindingBackend = !1;
		}
	}
	notifyListeners(e) {
		let t = this.listenerGeneration;
		this.listeners.forEach((n, r) => {
			n > t || this.listeners.get(r) === n && b$5(r, e);
		});
	}
	createListenerCleanup(e, t) {
		return () => {
			this.listeners.get(e) === t && (this.listeners.delete(e), this.listeners.size === 0 && (this.unsubscribeFromBackend?.(), this.unsubscribeFromBackend = null));
		};
	}
	snapshot() {
		let e = this.resolveBackend(), t = {
			keyboard: e.getKeyboard(),
			mouse: e.getMouse()
		}, n = e.getGamepad?.(), r = e.getTouch?.();
		return n && (t.gamepad = n), r && (t.touch = r), t;
	}
	resolveDefaultGamepad() {
		return O$9().getState().gamepad;
	}
	resolveDefaultTouch() {
		return O$9().getState().touch;
	}
}())();
function j$5() {
	return A$2;
}
function M$6() {
	return j$5();
}
function N$6(e) {
	return e ? k$4(e) : M$6();
}
var P$7 = (() => (() => ({
	isActive: !1,
	queue: {
		actions: [],
		currentIndex: 0,
		isRunning: !1,
		isPaused: !1,
		loop: !1,
		maxRetries: 3
	},
	currentAction: null,
	executionStats: {
		totalExecuted: 0,
		successRate: 100,
		averageTime: 0,
		errors: []
	},
	settings: {
		throttle: 100,
		autoStart: !1,
		trackProgress: !0,
		showVisualCues: !0
	},
	lastUpdate: Date.now()
})))();
var F$4 = (() => (() => ({
	queueLength: 0,
	executionTime: 0,
	performance: 100,
	memoryUsage: 0,
	errorRate: 0,
	frameTime: 0
})))();
var I$5 = (() => (() => ({
	maxConcurrentActions: 1,
	defaultDelay: 100,
	retryDelay: 1e3,
	timeoutDuration: 5e3,
	enableLogging: !0,
	visualCues: {
		showPath: !0,
		showTargets: !0,
		lineColor: "#00ff00",
		targetColor: "#ff0000"
	}
})))();
var L$3 = (() => class extends u$6 {
	constructor(e = !1) {
		super(P$7, F$4), this.waitForMovementCompletion = e, this.executionGeneration = 0, this.executionRunId = 0, this.executionTimer = null, this.executionDelaySettler = null, this.eventCallbacks = new Map(), this.isDisposing = !1, this.isResetting = !1, this.stoppedDispatchRunIds = new Set(), this.movementSettler = null, this.actionRetryCount = 0, this.config = I$5();
	}
	performUpdate(e) {}
	createUpdateArgs(e) {
		return this.createDefaultUpdateArgs(e);
	}
	getConfig() {
		return {
			...this.config,
			visualCues: { ...this.config.visualCues }
		};
	}
	addAction(e) {
		let t = n$3("action"), n = {
			...e,
			id: t,
			timestamp: Date.now()
		};
		return this.state.queue.actions.push(n), this.updateMetrics(0), this.emit("actionAdded", n), this.state.settings.autoStart && !this.state.queue.isRunning && this.runDetached(() => this.start()), t;
	}
	removeAction(e) {
		let t = this.state.queue.actions.findIndex((t) => t.id === e);
		return t !== -1 && (this.state.queue.isRunning && t === this.state.queue.currentIndex ? this.stop() : t < this.state.queue.currentIndex && this.state.queue.currentIndex--, this.state.queue.actions.splice(t, 1), this.updateMetrics(0), this.emit("actionRemoved", e), !0);
	}
	clearQueue() {
		this.state.queue.isRunning && this.stop(), this.state.queue.actions = [], this.state.queue.currentIndex = 0, this.updateMetrics(0), this.emit("queueCleared");
	}
	async start() {
		if (this.isDisposed || this.isDisposing || this.isResetting || this.state.queue.actions.length === 0 || this.state.queue.isRunning) return;
		this.state.queue.isRunning = !0, this.state.queue.isPaused = !1, this.actionRetryCount = 0;
		let e = this.beginExecution();
		if (this.emit("automationStarted"), this.isExecutionActive(e)) try {
			await this.executeNext(e);
		} catch (e) {
			this.logUnexpectedError(e);
		}
	}
	pause() {
		this.isDisposed || this.isDisposing || !this.state.queue.isRunning || this.state.queue.isPaused || (this.state.queue.isPaused = !0, this.invalidateExecution(), this.emit("automationPaused"));
	}
	resume() {
		if (this.isDisposed || this.isDisposing || !this.state.queue.isRunning || !this.state.queue.isPaused) return;
		this.state.queue.isPaused = !1;
		let e = this.beginExecution();
		this.emit("automationResumed"), this.isExecutionActive(e) && this.runDetached(() => this.executeNext(e));
	}
	stop() {
		this.isDisposed || this.isDisposing || this.stopExecution(!1);
	}
	reset() {
		if (!(this.isDisposed || this.isDisposing || this.isResetting)) {
			this.isResetting = !0;
			try {
				super.reset();
			} finally {
				this.isResetting = !1;
			}
		}
	}
	async executeNext(e) {
		if (!this.isExecutionActive(e)) return;
		if (this.state.queue.currentIndex >= this.state.queue.actions.length) {
			if (this.state.queue.loop) this.state.queue.currentIndex = 0;
			else {
				this.completeExecution(e);
				return;
			}
		}
		if (!this.isExecutionActive(e)) return;
		let t = this.state.queue.actions[this.state.queue.currentIndex];
		if (t && (this.state.currentAction = t, this.emit("actionStarted", t), this.isExecutionActive(e))) try {
			if (!await this.executeAction(t, e) || !this.isExecutionActive(e) || (this.state.executionStats.totalExecuted++, this.actionRetryCount = 0, this.state.queue.currentIndex++, this.emit("actionCompleted", t), !this.isExecutionActive(e))) return;
			let n = t.delay || this.state.settings.throttle;
			this.scheduleExecution(e, n);
		} catch (n) {
			if (!this.isExecutionActive(e)) return;
			this.handleExecutionError(t, n instanceof Error ? n : Error(String(n)), e);
		}
	}
	async executeAction(e, t) {
		if (e.beforeCallback && (e.beforeCallback(), !this.isExecutionActive(t))) return !1;
		let n = Date.now();
		switch (e.type) {
			case "move":
				if (e.target) {
					if (this.waitForMovementCompletion) {
						let n = new Promise((e, t) => {
							let n = () => {
								this.executionTimer !== null && clearTimeout(this.executionTimer), this.executionTimer = null, this.movementSettler = null, this.executionDelaySettler = null;
							};
							this.movementSettler = () => {
								n(), e(!0);
							}, this.executionDelaySettler = () => {
								n(), e(!1);
							}, this.executionTimer = setTimeout(() => {
								n(), t(Error("Movement timed out"));
							}, this.config.timeoutDuration);
						});
						if (this.emit("moveRequested", e.target), !await n || !this.isExecutionActive(t)) return !1;
						break;
					}
					if (this.emit("moveRequested", e.target), !this.isExecutionActive(t)) return !1;
				}
				break;
			case "click":
				if (e.target && (this.emit("clickRequested", e.target), !this.isExecutionActive(t))) return !1;
				break;
			case "wait":
				if (!await this.waitForDelay(e.duration || 1e3) || !this.isExecutionActive(t)) return !1;
				break;
			case "key":
				if (e.key && (this.emit("keyRequested", e.key), !this.isExecutionActive(t))) return !1;
				break;
			case "custom": if (this.emit("customActionRequested", e.data), !this.isExecutionActive(t)) return !1;
		}
		let r = Date.now() - n;
		return e.afterCallback && (e.afterCallback(), !this.isExecutionActive(t)) ? !1 : (this.updateExecutionStats(r), !0);
	}
	handleExecutionError(e, t, n) {
		if (this.isExecutionActive(n) && (this.state.executionStats.errors.push(`${e.id}: ${t.message}`), this.emit("actionError", {
			action: e,
			error: t
		}), this.isExecutionActive(n))) {
			if (this.actionRetryCount < this.state.queue.maxRetries) {
				this.actionRetryCount++, this.scheduleExecution(n, this.config.retryDelay);
				return;
			}
			this.actionRetryCount = 0, this.state.queue.currentIndex++, this.scheduleExecution(n, this.state.settings.throttle);
		}
	}
	scheduleExecution(e, t) {
		this.runDetached(async () => {
			await this.waitForDelay(t) && this.isExecutionActive(e) && await this.executeNext(e);
		});
	}
	waitForDelay(e) {
		return this.cancelExecutionDelay(), new Promise((t) => {
			let n = !1, r = null, i = null, a = (e) => {
				n || (n = !0, r !== null && this.executionTimer === r && (this.executionTimer = null), i !== null && this.executionDelaySettler === i && (this.executionDelaySettler = null), t(e));
			};
			r = setTimeout(() => a(!0), e), i = () => {
				r !== null && clearTimeout(r), a(!1);
			}, this.executionTimer = r, this.executionDelaySettler = i;
		});
	}
	beginExecution() {
		return this.executionGeneration++, this.executionRunId++, this.cancelExecutionDelay(), this.executionGeneration;
	}
	completeMovement() {
		let e = this.movementSettler;
		e && (this.movementSettler = null, this.executionDelaySettler = null, e());
	}
	invalidateExecution() {
		return this.executionGeneration++, this.cancelExecutionDelay(), this.executionGeneration;
	}
	cancelExecutionDelay() {
		let e = this.executionDelaySettler;
		if (e) {
			e();
			return;
		}
		let t = this.executionTimer;
		t !== null && (clearTimeout(t), this.executionTimer === t && (this.executionTimer = null));
	}
	stopExecution(e) {
		if (!(e || this.state.queue.isRunning || this.state.queue.isPaused || this.state.currentAction !== null || this.executionTimer !== null || this.executionDelaySettler !== null)) return this.executionGeneration;
		let t = this.invalidateExecution();
		return this.state.queue.isRunning = !1, this.state.queue.isPaused = !1, this.state.currentAction = null, this.emitAutomationStopped(), t;
	}
	emitAutomationStopped() {
		let e = this.executionRunId;
		if (!this.stoppedDispatchRunIds.has(e)) {
			this.stoppedDispatchRunIds.add(e);
			try {
				this.emit("automationStopped");
			} finally {
				this.stoppedDispatchRunIds.delete(e);
			}
		}
	}
	completeExecution(e) {
		if (!this.isExecutionActive(e)) return;
		let t = this.stopExecution(!0);
		this.isStoppedGeneration(t) && this.emit("automationCompleted");
	}
	isExecutionActive(e) {
		return e === this.executionGeneration && this.state.queue.isRunning && !this.state.queue.isPaused && !this.isDisposed && !this.isDisposing;
	}
	isStoppedGeneration(e) {
		return e === this.executionGeneration && !this.state.queue.isRunning && !this.state.queue.isPaused && !this.isDisposed && !this.isDisposing;
	}
	runDetached(e) {
		try {
			e().catch((e) => this.logUnexpectedError(e));
		} catch (e) {
			this.logUnexpectedError(e);
		}
	}
	logUnexpectedError(e) {
		i$9.error(`[${this.constructor.name}] Unexpected automation execution error:`, e instanceof Error ? e : String(e));
	}
	updateExecutionStats(e) {
		let t = this.state.executionStats;
		t.averageTime = (t.averageTime * t.totalExecuted + e) / (t.totalExecuted + 1);
	}
	updateMetrics(e) {
		super.updateMetrics(e), this.metrics.queueLength = this.state.queue.actions.length, this.metrics.errorRate = this.state.executionStats.errors.length / Math.max(this.state.executionStats.totalExecuted, 1) * 100;
	}
	emit(e, t) {
		e !== "stateChanged" && this.emit("stateChanged");
		let r = this.eventCallbacks.get(e);
		if (r) for (let i of [...r]) try {
			i(t);
		} catch (t) {
			i$9.error(`[${this.constructor.name}] Error in ${e} event listener:`, t instanceof Error ? t : String(t));
		}
	}
	addEventListener(e, t) {
		let n = this.eventCallbacks.get(e) ?? [];
		n.push(t), this.eventCallbacks.set(e, n);
	}
	removeEventListener(e, t) {
		let n = this.eventCallbacks.get(e);
		if (!n) return;
		let r = n.indexOf(t);
		r > -1 && n.splice(r, 1);
	}
	updateSettings(e) {
		Object.assign(this.state.settings, e), this.emit("stateChanged");
	}
	updateConfig(e) {
		Object.assign(this.config, e), this.emit("stateChanged");
	}
	restoreResetDefaults() {
		Object.assign(this.state, P$7(), { lastUpdate: 0 }), Object.assign(this.metrics, F$4(), { frameTime: 0 }), this.config = I$5();
	}
	onReset() {
		this.config = I$5(), this.stopExecution(!0), this.clearQueue(), this.restoreResetDefaults(), this.emit("stateChanged"), super.onReset();
	}
	onDispose() {
		this.isDisposing || (this.isDisposing = !0, this.stopExecution(!0), this.eventCallbacks.clear(), super.onDispose());
	}
})();
var R$2 = (() => null)();
var z$3 = (() => new Set())();
function B$3() {
	return (!R$2 || R$2.isDisposed) && (R$2 = new L$3(!0), R$2.addEventListener("stateChanged", () => {
		for (let e of z$3) e();
	})), R$2;
}
function ke$1(e) {
	return z$3.add(e), () => z$3.delete(e);
}
var V$4 = (() => class e {
	static {
		this.globalInstance = null;
	}
	static {
		this.movementOwners = new WeakMap();
	}
	static getGlobal() {
		return e.globalInstance ||= new e({ automationSystem: B$3() }), e.globalInstance;
	}
	static disposeGlobal() {
		e.globalInstance?.dispose(), e.globalInstance?.automationSystem.dispose(), e.globalInstance = null;
	}
	constructor(e = {}) {
		this.MAX_COMMAND_HISTORY = 1e3, this.MAX_EVENT_QUEUE = 500, this.SYNC_DELAY_MS = 16, this.engineListenerCleanups = [], this.report = e.report ?? a$7, this.interactionSystem = e.interactionSystem ?? O$9(), this.inputBackend = e.inputBackend ?? N$6(this.interactionSystem), this.automationSystem = e.automationSystem ?? new L$3(), this.ownsAutomationSystem = e.automationSystem === void 0, this.state = {
			isActive: !0,
			lastCommand: null,
			commandHistory: [],
			syncStatus: "idle"
		}, this.eventSubscribers = new Map(), this.eventQueue = [], this.syncTimer = null, this.visibilityCleanup = null, this.eventListeners = new Set(), this.interactables = new Map(), this.hoveredInteractableIds = new Set(), this.setupEngineListeners(), this.setupVisibilityListener();
	}
	setupEngineListeners() {
		let t = !1, n = null, r = new n$4.Vector3(), i = () => {
			n && e.movementOwners.get(n) === a && e.movementOwners.delete(n), n = null, t = !1;
		}, a = (e) => {
			i(), e !== this.automationSystem && this.automationSystem.stop();
		}, s = (i) => {
			if (!(i instanceof n$4.Vector3)) return;
			let s = this.inputBackend.getMouse(), c = e.movementOwners.get(s);
			if (e.movementOwners.set(s, a), c !== a && c?.(this.automationSystem), e.movementOwners.get(s) !== a) return;
			n = s, t = !0, r.copy(i);
			let l = i;
			this.executeCommand({
				type: "input",
				action: "moveTo",
				data: { target: l }
			});
		}, c = (e) => {
			if (!(e instanceof n$4.Vector3)) return;
			let t = e;
			this.executeCommand({
				type: "input",
				action: "clickAt",
				data: { target: t }
			});
		}, l = (e) => {
			if (typeof e != "string") return;
			let t = e;
			this.executeCommand({
				type: "input",
				action: "keyPress",
				data: { key: t }
			});
		};
		this.automationSystem.addEventListener("moveRequested", s), this.automationSystem.addEventListener("clickRequested", c), this.automationSystem.addEventListener("keyRequested", l);
		let u = () => {
			t && (i(), this.inputBackend.updateMouse({
				isActive: !1,
				shouldRun: !1
			}));
		};
		this.automationSystem.addEventListener("automationPaused", u), this.automationSystem.addEventListener("automationStopped", u), this.automationSystem.addEventListener("actionError", u);
		let d = this.inputBackend.subscribe?.(({ mouse: e }) => {
			t && (!e.isActive || !e.target.equals(r)) && (i(), !e.isActive && e.hasArrived && e.target.equals(r) ? this.automationSystem.completeMovement() : this.automationSystem.stop());
		});
		this.engineListenerCleanups.push(() => this.automationSystem.removeEventListener("moveRequested", s), () => this.automationSystem.removeEventListener("clickRequested", c), () => this.automationSystem.removeEventListener("keyRequested", l), () => this.automationSystem.removeEventListener("automationPaused", u), () => this.automationSystem.removeEventListener("automationStopped", u), () => this.automationSystem.removeEventListener("actionError", u), () => d?.(), u);
	}
	executeCommand(e) {
		if (!e || typeof e != "object") {
			i$9.warn(`[${this.constructor.name}] Invalid command passed to executeCommand`);
			return;
		}
		if (!e.type || !e.action) {
			i$9.warn(`[${this.constructor.name}] Command missing required fields: type or action`);
			return;
		}
		try {
			let t = {
				...e,
				timestamp: Date.now()
			};
			switch (this.state.lastCommand = t, this.state.commandHistory.push(t), this.state.commandHistory.length > this.MAX_COMMAND_HISTORY && this.state.commandHistory.splice(0, this.state.commandHistory.length - this.MAX_COMMAND_HISTORY), this.emitEvent({
				type: t.type,
				event: "commandExecuted",
				data: t,
				timestamp: Date.now()
			}), e.type) {
				case "input":
					this.handleInputCommand(t);
					break;
				case "automation": this.handleAutomationCommand(t);
			}
		} catch (t) {
			this.report(t, {
				source: "command:interaction",
				label: `${e.type}.${e.action}`
			});
		}
	}
	handleInputCommand(e) {
		let { action: t, data: n } = e;
		switch (t) {
			case "updateKeyboard":
				this.inputBackend.updateKeyboard(n), this.notifyListeners();
				break;
			case "updateMouse":
				this.inputBackend.updateMouse(n), this.notifyListeners();
				break;
			case "updateGamepad":
				this.inputBackend.updateGamepad?.(n);
				break;
			case "updateTouch":
				this.inputBackend.updateTouch?.(n);
				break;
			case "setConfig":
				this.interactionSystem.setConfig(n);
				break;
			case "moveTo":
				n && typeof n == "object" && "target" in n && n.target instanceof n$4.Vector3 && this.inputBackend.updateMouse({
					target: n.target,
					isActive: !0,
					hasArrived: !1
				}), this.emitEvent({
					type: "input",
					event: "moveToRequested",
					data: n,
					timestamp: Date.now()
				});
				break;
			case "clickAt":
				this.emitEvent({
					type: "input",
					event: "clickAtRequested",
					data: n,
					timestamp: Date.now()
				});
				break;
			case "keyPress": this.emitEvent({
				type: "input",
				event: "keyPressRequested",
				data: n,
				timestamp: Date.now()
			});
		}
	}
	handleAutomationCommand(e) {
		let { action: t, data: n } = e;
		switch (t) {
			case "addAction":
				this.automationSystem.addAction(n);
				break;
			case "removeAction":
				this.automationSystem.removeAction(n);
				break;
			case "start":
				this.automationSystem.start();
				break;
			case "pause":
				this.automationSystem.pause();
				break;
			case "resume":
				this.automationSystem.resume();
				break;
			case "stop":
				this.automationSystem.stop();
				break;
			case "clearQueue":
				this.automationSystem.clearQueue();
				break;
			case "updateSettings": this.automationSystem.updateSettings(n);
		}
	}
	snapshot() {
		let e = this.createInteractionSnapshot(), t = this.interactionSystem.getConfig(), n = this.interactionSystem.getMetrics(), r = this.automationSystem.getState(), i = this.automationSystem.getConfig(), a = this.automationSystem.getMetrics();
		return {
			interaction: {
				state: e,
				config: t,
				metrics: n
			},
			automation: {
				state: r,
				config: i,
				metrics: a
			},
			bridge: this.state
		};
	}
	subscribe(e, t) {
		if (typeof e == "string") {
			let n = e, r = t;
			if (typeof r != "function") return () => {};
			let i = this.eventSubscribers.get(n) ?? [];
			return i.push(r), this.eventSubscribers.set(n, i), this.scheduleSync(), () => this.unsubscribe(n, r);
		}
		let n = e;
		return this.eventListeners.add(n), () => this.eventListeners.delete(n);
	}
	unsubscribe(e, t) {
		let n = this.eventSubscribers.get(e);
		if (!n) return;
		let r = n.indexOf(t);
		r !== -1 && (n.splice(r, 1), n.length === 0 ? this.eventSubscribers.delete(e) : this.eventSubscribers.set(e, n), this.eventSubscribers.size === 0 && this.cancelSync());
	}
	notifyListeners() {
		let e = this.inputBackend.getKeyboard(), t = this.inputBackend.getMouse();
		this.eventListeners.forEach((n) => n({
			keyboard: e,
			mouse: t
		}));
	}
	createInteractionSnapshot() {
		let e = this.interactionSystem.getState();
		return {
			...e,
			keyboard: this.inputBackend.getKeyboard(),
			mouse: this.inputBackend.getMouse(),
			gamepad: this.inputBackend.getGamepad?.() ?? e.gamepad,
			touch: this.inputBackend.getTouch?.() ?? e.touch
		};
	}
	registerInteractable(e) {
		e?.id && this.interactables.set(e.id, e);
	}
	unregisterInteractable(e) {
		e && (this.interactables.delete(e), this.hoveredInteractableIds.delete(e));
	}
	getInteractable(e) {
		return this.interactables.get(e);
	}
	updateHoveredObjects(e) {
		let t = new Set();
		for (let n of e) {
			let e = n?.object?.userData?.id;
			typeof e == "string" && t.add(e);
		}
		for (let e of this.hoveredInteractableIds) {
			if (t.has(e)) continue;
			let n = this.interactables.get(e);
			n && n.active !== !1 && n.onPointerOut?.();
		}
		for (let e of t) {
			if (this.hoveredInteractableIds.has(e)) continue;
			let t = this.interactables.get(e);
			t && t.active !== !1 && t.onPointerOver?.();
		}
		this.hoveredInteractableIds = t;
	}
	handleClick(e) {
		let t = e?.object?.userData?.id;
		if (typeof t != "string") return;
		let n = this.interactables.get(t);
		n && n.active !== !1 && n.onClick?.();
	}
	emitEvent(e) {
		this.eventSubscribers.size !== 0 && (this.eventQueue.push(e), this.eventQueue.length > this.MAX_EVENT_QUEUE && this.eventQueue.splice(0, this.eventQueue.length - this.MAX_EVENT_QUEUE), this.scheduleSync());
	}
	dispatchEvent(e) {
		let t = [
			e.event,
			e.type,
			"*"
		];
		for (let n of t) {
			let t = this.eventSubscribers.get(n);
			t && t.length !== 0 && t.forEach((t) => {
				try {
					t(e);
				} catch (e) {
					console.error("Event callback error:", e);
				}
			});
		}
	}
	setupVisibilityListener() {
		if (typeof document > "u" || typeof document.addEventListener != "function") return;
		let e = () => {
			if (document.hidden) {
				this.cancelSync();
				return;
			}
			this.eventQueue.length > 0 && this.scheduleSync();
		};
		document.addEventListener("visibilitychange", e), this.visibilityCleanup = () => document.removeEventListener("visibilitychange", e);
	}
	cancelSync() {
		this.syncTimer !== null && (clearTimeout(this.syncTimer), this.syncTimer = null);
	}
	scheduleSync() {
		this.syncTimer === null && (typeof document < "u" && document.hidden || this.eventSubscribers.size !== 0 && (this.syncTimer = window.setTimeout(() => {
			this.syncTimer = null, this.state.syncStatus = "syncing";
			try {
				this.processEventQueue(), this.updateMetrics();
			} catch (e) {
				this.state.syncStatus = "error", console.error("Sync error:", e);
			}
			this.state.syncStatus = "idle", this.eventQueue.length > 0 && this.eventSubscribers.size > 0 && this.scheduleSync();
		}, this.SYNC_DELAY_MS)));
	}
	processEventQueue() {
		let e = this.eventQueue.splice(0, 10);
		for (let t of e) this.dispatchEvent(t);
		e.length > 0 && this.dispatchEvent({
			type: "sync",
			event: "batchProcessed",
			data: { count: e.length },
			timestamp: Date.now()
		});
	}
	updateMetrics() {
		let e = this.interactionSystem.getMetrics(), t = this.automationSystem.getMetrics();
		this.dispatchEvent({
			type: "sync",
			event: "metricsUpdated",
			data: {
				interaction: e,
				automation: t
			},
			timestamp: Date.now()
		});
	}
	getInteractionSystem() {
		return this.interactionSystem;
	}
	getAutomationSystem() {
		return this.automationSystem;
	}
	reset() {
		this.interactionSystem.reset(), this.automationSystem.reset(), this.state.commandHistory = [], this.state.lastCommand = null, this.eventQueue = [], this.notifyListeners();
	}
	dispose() {
		this.cancelSync(), this.visibilityCleanup?.(), this.visibilityCleanup = null, this.engineListenerCleanups.forEach((e) => e()), this.engineListenerCleanups = [], this.ownsAutomationSystem && this.automationSystem.dispose(), this.eventSubscribers.clear(), this.eventQueue = [], this.state.commandHistory = [], this.eventListeners.clear(), this.interactables.clear(), this.hoveredInteractableIds.clear();
	}
	cleanup() {
		this.dispose();
	}
	getKeyboardState() {
		return this.inputBackend.getKeyboard();
	}
	getMouseState() {
		return this.inputBackend.getMouse();
	}
})();
var H$5 = (() => (() => ({
	keyboard: {
		forward: !1,
		backward: !1,
		leftward: !1,
		rightward: !1,
		shift: !1,
		space: !1,
		keyZ: !1,
		keyR: !1,
		keyF: !1,
		keyE: !1,
		escape: !1
	},
	mouse: {
		target: new n$4.Vector3(),
		angle: 0,
		isActive: !1,
		shouldRun: !1,
		isLookAround: !1,
		buttons: {
			left: !1,
			right: !1,
			middle: !1
		},
		wheel: 0,
		position: new n$4.Vector2()
	},
	gamepad: {
		connected: !1,
		leftStick: new n$4.Vector2(),
		rightStick: new n$4.Vector2(),
		triggers: {
			left: 0,
			right: 0
		},
		buttons: {},
		vibration: {
			weak: 0,
			strong: 0
		}
	},
	touch: {
		touches: [],
		gestures: {
			pinch: 1,
			rotation: 0,
			pan: new n$4.Vector2()
		}
	},
	lastUpdate: 0,
	isActive: !0
})))();
var U$5 = (() => (() => ({
	isActive: !1,
	queue: {
		actions: [],
		currentIndex: 0,
		isRunning: !1,
		isPaused: !1,
		loop: !1,
		maxRetries: 3
	},
	currentAction: null,
	executionStats: {
		totalExecuted: 0,
		successRate: 100,
		averageTime: 0,
		errors: []
	},
	settings: {
		throttle: 100,
		autoStart: !1,
		trackProgress: !0,
		showVisualCues: !0
	}
})))();
var W$5 = (() => (() => ({
	isActive: !0,
	lastCommand: null,
	commandHistory: [],
	syncStatus: "idle"
})))();
var G$4 = (() => (() => ({
	sensitivity: {
		mouse: 1,
		gamepad: 1,
		touch: 1
	},
	deadzone: {
		gamepad: .1,
		touch: .05
	},
	smoothing: {
		mouse: .1,
		gamepad: .2
	},
	invertY: !1,
	enableVibration: !0
})))();
var K$6 = (() => (() => ({
	maxConcurrentActions: 1,
	defaultDelay: 100,
	retryDelay: 1e3,
	timeoutDuration: 5e3,
	enableLogging: !0,
	visualCues: {
		showPath: !0,
		showTargets: !0,
		lineColor: "#00ff00",
		targetColor: "#ff0000"
	}
})))();
var q$5 = (() => (() => ({
	lastUpdate: 0,
	inputLatency: 0,
	frameTime: 0,
	eventCount: 0,
	activeInputs: [],
	performanceScore: 100
})))();
var J$3 = (() => (() => ({
	queueLength: 0,
	executionTime: 0,
	performance: 100,
	memoryUsage: 0,
	errorRate: 0
})))();
var Y$5 = (() => !1)();
var Ae$1 = (() => ((e) => {
	if (Y$5) return;
	Y$5 = !0;
	let t = !1;
	j$5().subscribe?.(({ keyboard: n, mouse: r, gamepad: i, touch: a }) => {
		if (!t) {
			t = !0;
			return;
		}
		e((e) => ({ interaction: {
			...e.interaction,
			keyboard: n,
			mouse: r,
			gamepad: i ?? e.interaction.gamepad,
			touch: a ?? e.interaction.touch
		} }));
	});
}))();
function X$5(e) {
	return (t) => {
		let n = () => e?.inputBackend ?? j$5(), r = () => e?.getAutomationSystem() ?? B$3(), i = () => e?.getAutomationSystem() ?? V$4.getGlobal().getAutomationSystem();
		return e ? e.subscribeInput(({ keyboard: e, mouse: n, gamepad: r, touch: i }) => t((t) => ({ interaction: {
			...t.interaction,
			keyboard: e,
			mouse: n,
			gamepad: r ?? t.interaction.gamepad,
			touch: i ?? t.interaction.touch
		} }))) : Ae$1(t), (e?.subscribeAutomation ?? ke$1)(() => {
			let e = r(), n = e.getState();
			t((t) => ({
				automation: {
					...n,
					queue: {
						...n.queue,
						actions: [...n.queue.actions]
					},
					settings: { ...n.settings },
					executionStats: {
						...n.executionStats,
						errors: [...n.executionStats.errors]
					}
				},
				config: {
					...t.config,
					automation: e.getConfig()
				},
				metrics: {
					...t.metrics,
					automation: { ...e.getMetrics() }
				}
			}));
		}), {
			interaction: H$5(),
			automation: U$5(),
			bridge: W$5(),
			config: {
				interaction: G$4(),
				automation: K$6()
			},
			metrics: {
				interaction: q$5(),
				automation: J$3()
			},
			dispatchInput: (e) => {
				n().updateMouse(e);
			},
			addAutomationAction: (e) => i().addAction(e),
			removeAutomationAction: (e) => {
				r().removeAction(e);
			},
			startAutomation: () => {
				i().start();
			},
			pauseAutomation: () => r().pause(),
			resumeAutomation: () => r().resume(),
			stopAutomation: () => r().stop(),
			clearAutomationQueue: () => r().clearQueue(),
			updateAutomationSettings: (e) => r().updateSettings(e),
			updateInteractionConfig: (e) => t((t) => ({ config: {
				...t.config,
				interaction: {
					...t.config.interaction,
					...e
				}
			} })),
			updateAutomationConfig: (e) => r().updateConfig(e),
			updateInteractionMetrics: (e) => t((t) => ({ metrics: {
				...t.metrics,
				interaction: {
					...t.metrics.interaction,
					...e
				}
			} })),
			updateAutomationMetrics: (e) => t((t) => ({ metrics: {
				...t.metrics,
				automation: {
					...t.metrics.automation,
					...e
				}
			} })),
			setBridgeStatus: (e) => t((t) => ({ bridge: {
				...t.bridge,
				syncStatus: e
			} })),
			addCommandToHistory: (e) => t((t) => ({ bridge: {
				...t.bridge,
				lastCommand: e,
				commandHistory: [...t.bridge.commandHistory, e].slice(-100)
			} })),
			resetInteractions: () => {
				r().reset(), t(() => ({
					interaction: H$5(),
					automation: U$5(),
					bridge: W$5(),
					config: {
						interaction: G$4(),
						automation: K$6()
					},
					metrics: {
						interaction: q$5(),
						automation: J$3()
					}
				}));
			},
			updateMouse: (e) => {
				n().updateMouse(e);
			},
			updateKeyboard: (e) => {
				n().updateKeyboard(e);
			},
			updateGamepad: (e) => {
				n().updateGamepad?.(e);
			},
			updateTouch: (e) => {
				n().updateTouch?.(e);
			},
			setInteractionActive: (e) => t((t) => ({ interaction: {
				...t.interaction,
				isActive: e
			} }))
		};
	};
}
var Z$2 = (() => X$5())();
function je$1(e, t) {
	let n = new Set(), r = new Set(), i, a, o, s;
	return {
		services: {
			inputBackend: e,
			getAutomationSystem: () => (a || (a = new L$3(!0), a.addEventListener("stateChanged", () => {
				for (let e of r) e();
			}), o = new E$6(), s = new V$4({
				inputBackend: e,
				interactionSystem: o,
				automationSystem: a,
				...t ? { report: t } : {}
			})), a),
			subscribeInput: (e) => {
				n.add(e);
			},
			subscribeAutomation: (e) => {
				r.add(e);
			}
		},
		activate: () => {
			i ||= e.subscribe?.((e) => {
				for (let t of n) t(e);
			});
		},
		dispose: () => {
			i?.(), i = void 0;
			let e = a, t = s, n = o;
			e?.stop();
			try {
				t?.dispose();
			} finally {
				try {
					e?.dispose();
				} finally {
					n?.dispose(), a = void 0, s = void 0, o = void 0;
				}
			}
		}
	};
}
var Me$1 = (() => ((e) => ({
	meshes: new Map(),
	currentMeshId: null,
	addMesh: (t) => {
		e((e) => {
			let n = new Map(e.meshes);
			return n.set(t.id, t), { meshes: n };
		});
	},
	removeMesh: (t) => {
		e((e) => {
			let n = new Map(e.meshes);
			return n.delete(t), { meshes: n };
		});
	},
	updateMesh: (t, n) => {
		e((e) => {
			let r = e.meshes.get(t);
			if (r) {
				let i = {
					...r,
					...n
				}, a = new Map(e.meshes);
				return a.set(t, i), { meshes: a };
			}
			return e;
		});
	},
	setCurrentMeshId: (t) => {
		e({ currentMeshId: t });
	},
	tiles: new Map(),
	addTile: (t) => {
		e((e) => {
			let n = new Map(e.tiles);
			return n.set(t.id, t), { tiles: n };
		});
	},
	removeTile: (t) => {
		e((e) => {
			let n = new Map(e.tiles);
			return n.delete(t), { tiles: n };
		});
	},
	updateTile: (t, n) => {
		e((e) => {
			let r = e.tiles.get(t);
			if (r) {
				let i = {
					...r,
					...n
				}, a = new Map(e.tiles);
				return a.set(t, i), { tiles: a };
			}
			return e;
		});
	},
	tileGroups: new Map(),
	addTileGroup: (t) => {
		e((e) => {
			let n = new Map(e.tileGroups);
			return n.set(t.id, t), { tileGroups: n };
		});
	},
	removeTileGroup: (t) => {
		e((e) => {
			let n = new Map(e.tileGroups);
			n.delete(t);
			let r = new Map(e.tiles);
			return r.forEach((e) => {
				if (e.groupId === t) {
					let { groupId: t, ...n } = e;
					r.set(e.id, n);
				}
			}), {
				tileGroups: n,
				tiles: r
			};
		});
	},
	updateTileGroup: (t, n) => {
		e((e) => {
			let r = e.tileGroups.get(t);
			if (r) {
				let i = {
					...r,
					...n
				}, a = new Map(e.tileGroups);
				return a.set(t, i), { tileGroups: a };
			}
			return e;
		});
	},
	addTileToGroup: (t, n) => {
		e((e) => {
			let r = e.tiles.get(n);
			if (r && e.tileGroups.has(t)) {
				let i = new Map(e.tiles);
				return i.set(n, {
					...r,
					groupId: t
				}), { tiles: i };
			}
			return e;
		});
	},
	removeTileFromGroup: (t) => {
		e((e) => {
			let n = e.tiles.get(t);
			if (n?.groupId) {
				let r = new Map(e.tiles), { groupId: i, ...a } = n;
				return r.set(t, a), { tiles: r };
			}
			return e;
		});
	},
	walls: new Map(),
	addWall: (t) => {
		e((e) => {
			let n = new Map(e.walls);
			return n.set(t.id, t), { walls: n };
		});
	},
	removeWall: (t) => {
		e((e) => {
			let n = new Map(e.walls);
			return n.delete(t), { walls: n };
		});
	},
	updateWall: (t, n) => {
		e((e) => {
			let r = e.walls.get(t);
			if (r) {
				let i = {
					...r,
					...n
				}, a = new Map(e.walls);
				return a.set(t, i), { walls: a };
			}
			return e;
		});
	},
	wallGroups: new Map(),
	addWallGroup: (t) => {
		e((e) => {
			let n = new Map(e.wallGroups);
			return n.set(t.id, t), { wallGroups: n };
		});
	},
	removeWallGroup: (t) => {
		e((e) => {
			let n = new Map(e.wallGroups);
			n.delete(t);
			let r = new Map(e.walls);
			return r.forEach((e) => {
				if (e.groupId === t) {
					let { groupId: t, ...n } = e;
					r.set(e.id, n);
				}
			}), {
				wallGroups: n,
				walls: r
			};
		});
	},
	updateWallGroup: (t, n) => {
		e((e) => {
			let r = e.wallGroups.get(t);
			if (r) {
				let i = {
					...r,
					...n
				}, a = new Map(e.wallGroups);
				return a.set(t, i), { wallGroups: a };
			}
			return e;
		});
	},
	addWallToGroup: (t, n) => {
		e((e) => {
			let r = e.walls.get(n);
			if (r && e.wallGroups.has(t)) {
				let i = new Map(e.walls);
				return i.set(n, {
					...r,
					groupId: t
				}), { walls: i };
			}
			return e;
		});
	},
	removeWallFromGroup: (t) => {
		e((e) => {
			let n = e.walls.get(t);
			if (n?.groupId) {
				let r = new Map(e.walls), { groupId: i, ...a } = n;
				return r.set(t, a), { walls: r };
			}
			return e;
		});
	},
	npcs: new Map(),
	addNpc: (t) => {
		e((e) => {
			let n = new Map(e.npcs);
			return n.set(t.id, t), { npcs: n };
		});
	},
	removeNpc: (t) => {
		e((e) => {
			let n = new Map(e.npcs);
			return n.delete(t), { npcs: n };
		});
	},
	updateNpc: (t, n) => {
		e((e) => {
			let r = e.npcs.get(t);
			if (r) {
				let i = {
					...r,
					...n
				}, a = new Map(e.npcs);
				return a.set(t, i), { npcs: a };
			}
			return e;
		});
	},
	interactableObjects: new Map(),
	addInteractableObject: (t) => {
		e((e) => {
			let n = new Map(e.interactableObjects);
			return n.set(t.id, t), { interactableObjects: n };
		});
	},
	removeInteractableObject: (t) => {
		e((e) => {
			let n = new Map(e.interactableObjects);
			return n.delete(t), { interactableObjects: n };
		});
	},
	updateInteractableObject: (t, n) => {
		e((e) => {
			let r = e.interactableObjects.get(t);
			if (r) {
				let i = {
					...r,
					...n
				}, a = new Map(e.interactableObjects);
				return a.set(t, i), { interactableObjects: a };
			}
			return e;
		});
	}
})))();
var Ne = (() => (() => globalThis.__GAESUP_DEVTOOLS__ === !0))();
function Q$2(e = Z$2) {
	return create()(devtools(subscribeWithSelector((...t) => ({
		...ie$2(...t),
		...re$2(...t),
		...ae$2(...t),
		...g$6(...t),
		...ue$1(...t),
		...p$6(...t),
		...de$1(...t),
		...y$6(...t),
		...e(...t),
		...Me$1(...t)
	})), {
		name: "island-runtime",
		enabled: Ne()
	}));
}
function Pe(e = x$5(), t) {
	let n = je$1(e, t), r = Q$2(X$5(n.services));
	return n.activate(), Object.assign(r, {
		inputBackend: e,
		activateInteractions: n.activate,
		disposeInteractions: n.dispose
	});
}
var Fe$1 = (() => "gaesup.runtime.world-store")();
var $$2 = (() => createContext(null))();
var Ie = (() => $$2.Provider)();
var { useStore: Le, useStoreApi: Re } = (() => a$5("useGaesupStore", () => Q$2(), () => useContext($$2)))();
var ze$1 = (() => class {
	constructor() {
		this.engines = new Map(), this.snapshots = new Map(), this.eventListeners = new Set(), this.eventHandlers = new Map(), this.middlewares = [];
	}
	use(e) {
		this.middlewares.push(e);
	}
	hasEventObservers(e) {
		return this.middlewares.length > 0 || (this.eventHandlers.get(e)?.size ?? 0) > 0;
	}
	emit(e) {
		let t = this.eventHandlers.get(e.type);
		if (t && t.forEach((t) => t(e)), this.middlewares.length === 0) return;
		let n = 0, r = () => {
			if (n < this.middlewares.length) {
				let t = this.middlewares[n++];
				t?.(e, r);
			}
		};
		r();
	}
	on(e, t) {
		return this.eventHandlers.has(e) || this.eventHandlers.set(e, new Set()), this.eventHandlers.get(e).add(t), () => {
			this.eventHandlers.get(e)?.delete(t);
		};
	}
	register(e, ...t) {
		let n = this.buildEngine(e, ...t);
		if (!n) return;
		let r = this.engines.get(e);
		r !== n && (r && (r.dispose(), this.snapshots.delete(e)), this.engines.set(e, n), this.emit({
			type: "register",
			id: e,
			timestamp: Date.now(),
			data: { engine: n }
		}));
	}
	unregister(e) {
		let t = this.engines.get(e);
		t && (t.dispose(), this.engines.delete(e), this.snapshots.delete(e), this.emit({
			type: "unregister",
			id: e,
			timestamp: Date.now(),
			data: { engine: t }
		}));
	}
	getEngine(e) {
		return this.engines.get(e);
	}
	execute(e, t) {
		let r = this.getEngine(e);
		if (r) {
			if (!t || typeof t != "object") {
				i$9.warn(`[${this.constructor.name}] Ignored invalid command for ${e}`);
				return;
			}
			this.hasEventObservers("execute") && this.emit({
				type: "execute",
				id: e,
				timestamp: Date.now(),
				data: { command: t }
			}), this.executeCommand(r, t, e), this.notifyListeners(e);
		}
	}
	snapshot(e) {
		let t = this.getEngine(e);
		if (!t) return null;
		let n = this.createSnapshot(t, e);
		return n && this.hasEventObservers("snapshot") && this.emit({
			type: "snapshot",
			id: e,
			timestamp: Date.now(),
			data: { snapshot: n }
		}), n;
	}
	getCachedSnapshot(e) {
		return this.snapshots.get(e);
	}
	cacheSnapshot(e, t) {
		this.snapshots.set(e, t);
	}
	subscribe(e) {
		return this.eventListeners.add(e), () => this.eventListeners.delete(e);
	}
	notifyListeners(e) {
		if (this.eventListeners.size === 0) return;
		let t = this.snapshot(e);
		t && (this.cacheSnapshot(e, t), this.eventListeners.forEach((n) => n(t, e)));
	}
	getAllSnapshots() {
		let e = new Map();
		return this.engines.forEach((t, n) => {
			let r = this.snapshot(n);
			r && e.set(n, r);
		}), e;
	}
	dispose() {
		this.engines.forEach((e) => e.dispose()), this.engines.clear(), this.snapshots.clear(), this.eventListeners.clear(), this.eventHandlers.clear(), this.middlewares = [];
	}
})();
var Be$1 = (() => class e {
	static {
		this.instances = new Map();
	}
	static getOrCreateFor(t) {
		let n = e.instances.get(t);
		if (n) return n;
		let r = new t();
		return e.instances.set(t, r), r;
	}
	static get(t) {
		return e.instances.get(t) ?? null;
	}
	static dispose(t) {
		let n = e.instances.get(t);
		n && (e.instances.delete(t), n.dispose());
	}
	static disposeAll() {
		let t = [...e.instances.values()];
		e.instances.clear(), t.forEach((e) => e.dispose());
	}
})();
var Ve$1 = (() => !t$8() && !0)();
function He$1(e) {
	if (e === void 0) return;
	if (e === null) return null;
	let t = typeof e;
	return t === "object" || t === "string" || t === "number" || t === "boolean" || t === "bigint" || t === "symbol" ? e : String(e);
}
var Ue$1 = (() => class extends ze$1 {
	constructor(e = {}) {
		super(), Ve$1 && (e.metrics && this.use((e, t) => {
			i$9.log(`[Metrics] ${e.type} - ${e.id} at ${new Date(e.timestamp).toISOString()}`), t();
		}), e.eventLog && (this.on("register", (e) => {
			i$9.log(`[Event] Registered entity: ${e.id}`);
		}), this.on("execute", (e) => {
			i$9.log(`[Event] Executed command on ${e.id}:`, He$1(e.data?.command));
		}), this.on("unregister", (e) => {
			i$9.log(`[Event] Unregistered entity: ${e.id}`);
		})));
	}
})();
function e$6(e) {
	return e;
}
function t$6(t) {
	return e$6(`gaesup.runtime.${t}-store`);
}
function n$2() {
	let e = {
		requestId: 0,
		waypoints: [],
		threshold: 1,
		shouldRun: !1,
		listeners: new Set()
	};
	function t() {
		e.listeners.forEach((e) => e());
	}
	function n() {
		return e.requestId += 1, e.requestId;
	}
	function r(t) {
		return e.requestId === t;
	}
	function i(n, r, i) {
		e.waypoints = n, e.threshold = r, e.shouldRun = i, t();
	}
	function a() {
		e.waypoints.length !== 0 && (e.waypoints = [], t());
	}
	function o(t) {
		return e.listeners.add(t), () => e.listeners.delete(t);
	}
	function s() {
		return e.waypoints;
	}
	let c = {
		threshold: 0,
		shouldRun: !1
	};
	function l() {
		return c.threshold = e.threshold, c.shouldRun = e.shouldRun, c;
	}
	function u(n) {
		let r = e.waypoints[0];
		if (!r) return null;
		let i = n.x - r.x, a = n.z - r.z;
		return i * i + a * a > e.threshold * e.threshold ? r : (e.waypoints.shift(), t(), e.waypoints[0] ?? null);
	}
	return {
		nextClickNavigationRequest: n,
		isLatestClickNavigationRequest: r,
		setClickNavigationRoute: i,
		clearClickNavigationRoute: a,
		subscribeClickNavigationRoute: o,
		getClickNavigationRoute: s,
		getClickNavigationSettings: l,
		consumeReachedClickNavigationWaypoint: u
	};
}
var r$4 = (() => n$2())();
var f$7 = (() => class {
	constructor() {
		this.entries = [];
	}
	get size() {
		return this.entries.length;
	}
	push(e) {
		let t = this.entries, n = t.length;
		for (t.push(e); n > 0;) {
			let r = n - 1 >>> 1, i = t[r];
			if (i.f <= e.f) break;
			t[n] = i, n = r;
		}
		t[n] = e;
	}
	pop() {
		let e = this.entries, t = e[0], n = e.pop();
		if (e.length === 0 || !n) return t;
		let r = 0, i = e.length;
		for (; r * 2 + 1 < i;) {
			let t = r * 2 + 1, i = e[t + 1];
			i && i.f < e[t].f && (t += 1);
			let a = e[t];
			if (n.f <= a.f) break;
			e[r] = a, r = t;
		}
		return e[r] = n, t;
	}
})();
var p$5 = (() => 3e4)();
var m$6 = (() => 500)();
var h$5 = (() => null)();
var g$5 = (() => null)();
var v$4 = (() => 0)();
function y$5(e) {
	return e.endsWith("/") ? e : `${e}/`;
}
function b$4(e) {
	try {
		let t = globalThis.__GAESUP_WASM_BASE_URL__;
		if (t) return new URL(`wasm/${e}`, y$5(t)).toString();
		if (typeof document < "u" && typeof document.baseURI == "string" && document.baseURI.length > 0) return new URL(`wasm/${e}`, document.baseURI).toString();
	} catch {}
	return `/wasm/${e}`;
}
function x$4() {
	return b$4("gaesup_core.wasm");
}
async function S$4() {
	if (typeof WebAssembly > "u") return null;
	if (h$5) return h$5;
	if (Date.now() < v$4) return null;
	let e = () => (v$4 = Date.now() + p$5, h$5 = null, null);
	return h$5 = (async () => {
		let t;
		try {
			t = await fetch(x$4());
		} catch {
			return e();
		}
		if (t.status >= m$6) return e();
		try {
			if (!t.ok) return null;
			let e = await t.arrayBuffer(), { instance: n } = await WebAssembly.instantiate(e, {}), r = n.exports;
			return !r || !(r.memory instanceof WebAssembly.Memory) || typeof r.alloc_f32 != "function" || typeof r.dealloc_f32 != "function" ? null : (g$5 = r, g$5);
		} catch {
			return null;
		}
	})(), h$5;
}
var C$2 = (() => ({
	cellSize: 2,
	worldMinX: -200,
	worldMinZ: -200,
	worldMaxX: 200,
	worldMaxZ: 200,
	maxStepHeight: 1.1
}))();
var w$4 = (() => [
	[
		1,
		0,
		10
	],
	[
		-1,
		0,
		10
	],
	[
		0,
		1,
		10
	],
	[
		0,
		-1,
		10
	],
	[
		1,
		1,
		14
	],
	[
		1,
		-1,
		14
	],
	[
		-1,
		1,
		14
	],
	[
		-1,
		-1,
		14
	]
])();
var T$5 = (() => 1e-6)();
function E$5(e) {
	return !!(e && typeof e.alloc_u8 == "function" && typeof e.dealloc_u8 == "function" && typeof e.alloc_u32 == "function" && typeof e.dealloc_u32 == "function" && typeof e.astar_find_path == "function");
}
var D$5 = (() => class e {
	static {
		this.instance = null;
	}
	get isReady() {
		return this.ready;
	}
	constructor(e = {}) {
		this.hasHeightData = !1, this.hasBlockedData = !1, this.revision = 0, this.traversal = new Map(), this.synced = null, this.wasm = null, this.ready = !1, this.initialization = null, this.lifecycleGeneration = 0, this.gridPtr = 0, this.outPathPtr = 0, this.outCapacity = 512, this.config = {
			...C$2,
			...e
		};
		let { cellSize: t, worldMinX: n, worldMinZ: r, worldMaxX: i, worldMaxZ: a } = this.config;
		if (![
			t,
			n,
			r,
			i,
			a,
			this.config.maxStepHeight
		].every(Number.isFinite) || t <= 0 || i <= n || a <= r || this.config.maxStepHeight < 0) throw RangeError("Invalid navigation grid configuration");
		this.gridWidth = Math.ceil((i - n) / t), this.gridHeight = Math.ceil((a - r) / t);
		let o = this.gridWidth * this.gridHeight;
		if (!Number.isSafeInteger(o) || o <= 0) throw RangeError("Navigation grid capacity exceeded");
		this.grid = new Uint8Array(o).fill(1), this.costGrid = new Uint8Array(o).fill(1), this.heightGrid = new Float32Array(o);
	}
	static getInstance(t) {
		return e.instance ||= new e(t), e.instance;
	}
	init() {
		if (this.ready) return Promise.resolve(!0);
		if (this.initialization) return this.initialization;
		let e = this.lifecycleGeneration;
		return this.initialization = this.initialize(e), this.initialization;
	}
	async initialize(e) {
		let t = null, n = 0, r = 0, i = () => {
			let e = t, i = n, a = r;
			t = null, n = 0, r = 0, e && this.deallocateBuffers(e, i, a);
		};
		try {
			let a = await S$4();
			if (e !== this.lifecycleGeneration) return !1;
			if (E$5(a)) {
				t = a;
				let o = this.gridWidth * this.gridHeight;
				if (n = a.alloc_u8(o), e !== this.lifecycleGeneration || (r = a.alloc_u32(this.outCapacity * 2), e !== this.lifecycleGeneration)) return i(), !1;
				new Uint8Array(a.memory.buffer, n, o).set(this.grid);
			}
			return e === this.lifecycleGeneration ? (this.wasm = t, this.synced = null, this.gridPtr = n, this.outPathPtr = r, t = null, n = 0, r = 0, this.ready = !0, !0) : (i(), !1);
		} catch (e) {
			throw i(), e;
		} finally {
			e === this.lifecycleGeneration && (this.initialization = null);
		}
	}
	deallocateBuffers(e, t, n) {
		if (t) {
			try {
				e.dealloc_u8(t, this.gridWidth * this.gridHeight);
			} finally {
				n && e.dealloc_u32(n, this.outCapacity * 2);
			}
			return;
		}
		n && e.dealloc_u32(n, this.outCapacity * 2);
	}
	releaseBuffers() {
		let e = this.wasm, t = this.gridPtr, n = this.outPathPtr;
		this.wasm = null, this.synced = null, this.gridPtr = 0, this.outPathPtr = 0, e && this.deallocateBuffers(e, t, n);
	}
	syncToWasm(e) {
		!this.wasm || this.synced?.source === e && this.synced.revision === this.revision || (this.synced = {
			source: e,
			revision: this.revision
		}, new Uint8Array(this.wasm.memory.buffer, this.gridPtr, this.gridWidth * this.gridHeight).set(e));
	}
	cellIndex(e, t) {
		return t * this.gridWidth + e;
	}
	isGridCell(e, t) {
		return e >= 0 && e < this.gridWidth && t >= 0 && t < this.gridHeight;
	}
	setCell(e, t, n) {
		if (!this.isGridCell(e, t)) return;
		let r = this.cellIndex(e, t);
		this.grid[r] = n, this.costGrid[r] = n, this.revision++, n === 0 && (this.hasBlockedData = !0);
	}
	worldToGrid(e, t) {
		return [this.worldToGridX(e), this.worldToGridZ(t)];
	}
	worldToGridX(e) {
		let t = Math.floor((e - this.config.worldMinX) / this.config.cellSize);
		return Math.max(0, Math.min(t, this.gridWidth - 1));
	}
	worldToGridZ(e) {
		let t = Math.floor((e - this.config.worldMinZ) / this.config.cellSize);
		return Math.max(0, Math.min(t, this.gridHeight - 1));
	}
	gridToWorld(e, t, n) {
		let { cellSize: r, worldMinX: i, worldMinZ: a } = this.config;
		return [
			i + (e + .5) * r,
			n ?? this.heightGrid[this.cellIndex(e, t)] ?? 0,
			a + (t + .5) * r
		];
	}
	resolveAgentFootprint(e = {}) {
		let t = Math.max(0, e.clearance ?? 0), n = Math.max(0, e.agentRadius ?? 0) + t, r = Math.max(n, Math.max(0, e.agentWidth ?? 0) * .5 + t), i = Math.max(n, Math.max(0, e.agentDepth ?? 0) * .5 + t);
		return {
			halfWidth: r,
			halfDepth: i,
			hasClearance: r > T$5 || i > T$5
		};
	}
	footprintOverlapsBlockedCell(e, t, n) {
		let { cellSize: r } = this.config, i = .5 * r - n.halfWidth, a = .5 * r + n.halfWidth, o = .5 * r - n.halfDepth, s = .5 * r + n.halfDepth, c = Math.ceil(n.halfWidth / r), l = Math.ceil(n.halfDepth / r);
		for (let n = t - l; n <= t + l; n += 1) for (let l = e - c; l <= e + c; l += 1) {
			if (!this.isGridCell(l, n) || this.grid[this.cellIndex(l, n)] !== 0) continue;
			let c = (l - e) * r, u = (n - t) * r, d = a > c + T$5 && i < c + r - T$5, f = s > u + T$5 && o < u + r - T$5;
			if (d && f) return !0;
		}
		return !1;
	}
	canOccupyCell(e, t, n) {
		if (!this.isGridCell(e, t)) return !1;
		let r = this.cellIndex(e, t);
		return this.grid[r] === 0 ? !1 : !n.hasClearance || !this.footprintOverlapsBlockedCell(e, t, n);
	}
	traversalFor(e) {
		if (!e.hasClearance || !this.hasBlockedData) return null;
		let t = `${e.halfWidth}:${e.halfDepth}`, n = this.traversal.get(t);
		if (n?.revision === this.revision) return n;
		let r = n?.grid ?? new Uint8Array(this.grid.length);
		for (let t = 0; t < this.gridHeight; t += 1) for (let n = 0; n < this.gridWidth; n += 1) r[this.cellIndex(n, t)] = +!!this.canOccupyCell(n, t, e);
		return n = {
			revision: this.revision,
			grid: r,
			cost: n?.cost ?? null,
			costRevision: -1
		}, this.traversal.set(t, n), n;
	}
	traversalCostFor(e) {
		if (e.cost && e.costRevision === this.revision) return e.cost;
		let t = e.cost ?? new Uint8Array(this.costGrid.length);
		for (let n = 0; n < t.length; n += 1) t[n] = e.grid[n] === 0 ? 0 : this.costGrid[n] ?? 1;
		return e.cost = t, e.costRevision = this.revision, t;
	}
	setBlocked(e, t, n, r) {
		this.setRegion(e, t, n, r, 0);
	}
	setWalkable(e, t, n, r) {
		this.setRegion(e, t, n, r, 1);
	}
	reset(e = 1) {
		let t = Math.max(0, Math.min(255, Math.round(e)));
		this.grid.fill(t === 0 ? 0 : 1), this.costGrid.fill(t), this.revision++, this.heightGrid.fill(0), this.hasHeightData = !1, this.hasBlockedData = t === 0;
	}
	setRegion(e, t, n, r, i) {
		let { cellSize: a, worldMinX: o, worldMinZ: s } = this.config, c = n / 2, l = r / 2, u = Math.floor((e - c - o) / a), d = Math.floor((t - l - s) / a), f = Math.ceil((e + c - o) / a), p = Math.ceil((t + l - s) / a);
		for (let e = d; e < p; e++) for (let t = u; t < f; t++) this.setCell(t, e, i);
	}
	setCost(e, t, n) {
		let [r, i] = this.worldToGrid(e, t), a = this.cellIndex(r, i), o = Math.max(0, Math.min(255, Math.round(n)));
		this.costGrid[a] = this.grid[a] === 0 ? 0 : o, this.revision++, o === 0 && (this.grid[a] = 0, this.hasBlockedData = !0);
	}
	setHeight(e, t, n) {
		let [r, i] = this.worldToGrid(e, t);
		this.heightGrid[this.cellIndex(r, i)] = n, n !== 0 && (this.hasHeightData = !0);
	}
	setHeightRegion(e, t, n, r, i) {
		this.setHeightSampler(e, t, n, r, () => i);
	}
	setHeightSampler(e, t, n, r, i) {
		let { cellSize: a, worldMinX: o, worldMinZ: s } = this.config, c = n / 2, l = r / 2, u = Math.floor((e - c - o) / a), d = Math.floor((t - l - s) / a), f = Math.ceil((e + c - o) / a), p = Math.ceil((t + l - s) / a);
		for (let e = d; e < p; e++) for (let t = u; t < f; t++) {
			if (!this.isGridCell(t, e)) continue;
			let [n, , r] = this.gridToWorld(t, e, 0), a = i(n, r);
			this.heightGrid[this.cellIndex(t, e)] = a, a !== 0 && (this.hasHeightData = !0);
		}
	}
	sampleHeight(e, t) {
		return this.heightGrid[this.cellIndex(this.worldToGridX(e), this.worldToGridZ(t))] ?? 0;
	}
	hasNavigationConstraints() {
		return this.hasBlockedData || this.hasHeightData;
	}
	setBlockedFromBox(e) {
		let n = new n$4.Vector3(), r = new n$4.Vector3();
		e.getCenter(n), e.getSize(r), this.setBlocked(n.x, n.z, r.x, r.z);
	}
	findPath(e, t, n, r, i, a = !1) {
		if (!this.ready) return [];
		let o = typeof i == "object" && i ? i : {
			...i === void 0 ? {} : { y: i },
			weighted: a
		}, s = this.resolveAgentFootprint(o), c = o.y, l = o.weighted ?? a, [u, d] = this.worldToGrid(e, t), [f, p] = this.worldToGrid(n, r), m = this.traversalFor(s), h = m?.grid ?? this.grid, g = l && m ? this.traversalCostFor(m) : this.costGrid;
		return this.wasm && !this.hasHeightData ? this.findPathWasm(u, d, f, p, c, l, h, g) : this.findPathJS(u, d, f, p, c, l, h, g);
	}
	findPathWasm(e, t, n, r, i, a, o, s) {
		let c = this.wasm;
		if (a && typeof c.astar_find_path_weighted != "function") return this.findPathJS(e, t, n, r, i, !0, o, s);
		a ? this.syncToWasm(s) : this.syncToWasm(o);
		let l = (a ? c.astar_find_path_weighted : c.astar_find_path)(this.gridPtr, this.gridWidth, this.gridHeight, e, t, n, r, this.outPathPtr, this.outCapacity);
		if (l === 0) return [];
		if (l >= this.outCapacity) return this.findPathJS(e, t, n, r, i, a, o, s);
		let u = new Uint32Array(c.memory.buffer, this.outPathPtr, l * 2), d = [];
		for (let e = 0; e < l; e++) {
			let t = u[e * 2], n = u[e * 2 + 1];
			t !== void 0 && n !== void 0 && d.push(this.gridToWorld(t, n, i));
		}
		return d;
	}
	findPathJS(e, t, n, r, i, a, o = this.grid, s = this.costGrid) {
		let c = this.gridWidth, l = this.gridHeight, u = o, d = c * l, p = this.cellIndex(e, t), m = this.cellIndex(n, r);
		if (u[p] === 0 || u[m] === 0) return [];
		if (p === m) return [this.gridToWorld(n, r, i)];
		let h = new Uint32Array(d).fill(4294967295), g = new Uint32Array(d).fill(4294967295), _ = new Uint8Array(d);
		h[p] = 0;
		let v = new f$7();
		for (v.push({
			f: this.octileH(e, t, n, r),
			idx: p
		}); v.size > 0;) {
			let e = v.pop().idx;
			if (e === m) break;
			if (_[e]) continue;
			_[e] = 1;
			let t = e % c, i = e / c | 0, o = h[e];
			if (o !== void 0) for (let [d, f, p] of w$4) {
				let m = t + d, y = i + f;
				if (m < 0 || y < 0 || m >= c || y >= l) continue;
				let b = this.cellIndex(m, y);
				if (_[b] || u[b] === 0 || !this.canStepBetween(e, b) || d !== 0 && f !== 0 && (u[i * c + m] === 0 || u[y * c + t] === 0 || !this.canStepBetween(e, this.cellIndex(m, i)) || !this.canStepBetween(e, this.cellIndex(t, y)))) continue;
				let x = o + p * (a ? Math.max(1, s[b] ?? 1) : 1), S = h[b];
				S !== void 0 && x < S && (h[b] = x, g[b] = e, v.push({
					f: x + this.octileH(m, y, n, r),
					idx: b
				}));
			}
		}
		if (h[m] === 4294967295) return [];
		let y = [], b = m;
		for (; b !== p;) {
			y.push(this.gridToWorld(b % c, b / c | 0, i));
			let e = g[b];
			if (e === void 0 || (b = e, b === 4294967295)) return [];
		}
		return y.push(this.gridToWorld(e, t, i)), y.reverse(), y;
	}
	octileH(e, t, n, r) {
		let i = Math.abs(e - n), a = Math.abs(t - r);
		return Math.max(i, a) * 10 + Math.min(i, a) * 4;
	}
	canStepBetween(e, t) {
		return !this.hasHeightData || Math.abs((this.heightGrid[t] ?? 0) - (this.heightGrid[e] ?? 0)) <= this.config.maxStepHeight;
	}
	hasLineOfSight(e, t, n, r, i = {}) {
		return this.canTraverseSegment(e, t, n, r, i);
	}
	canTraverseSegment(e, t, n, r, i = {}) {
		let a = n - e, o = r - t, s = Math.sqrt(a * a + o * o), c = Math.max(1, Math.ceil(s / (this.config.cellSize * .5))), l = this.resolveAgentFootprint(i), u = -1, d = -1;
		for (let n = 0; n <= c; n++) {
			let r = n / c, s = this.worldToGridX(e + a * r), f = this.worldToGridZ(t + o * r);
			if (s === u && f === d) continue;
			let p = this.cellIndex(s, f);
			if (!(i.ignoreStart && n === 0) && !this.canOccupyCell(s, f, l) || u !== -1 && d !== -1 && !this.canStepBetween(this.cellIndex(u, d), p)) return !1;
			u = s, d = f;
		}
		return !0;
	}
	smoothPath(e, t, n, r = {}) {
		if (e.length === 0) return [];
		let i = t ?? e[0], a = n ?? e[e.length - 1];
		if (!i || !a) return [];
		let o = [i], s = +!!t, c = n ? e.length - 1 : e.length;
		for (let t = s; t < c; t++) {
			let n = e[t];
			n && o.push(n);
		}
		o.push(a);
		let l = [], u = 0;
		for (l.push(o[u]); u < o.length - 1;) {
			let e = o.length - 1, t = o[u];
			for (; e > u + 1 && !this.hasLineOfSight(t[0], t[2], o[e][0], o[e][2], r);) --e;
			l.push(o[e]), u = e;
		}
		return l;
	}
	simplifyPath(e) {
		if (e.length <= 2) return e;
		let t = e[0];
		if (!t) return [];
		let n = [t];
		for (let t = 1; t < e.length - 1; t++) {
			let r = n[n.length - 1], i = e[t], a = e[t + 1];
			if (!r || !i || !a) continue;
			let o = i[0] - r[0], s = i[2] - r[2], c = a[0] - i[0], l = a[2] - i[2];
			Math.abs(o * l - s * c) > .01 && n.push(i);
		}
		let r = e[e.length - 1];
		return r && n.push(r), n;
	}
	isWalkable(e, t, n = {}) {
		return this.canOccupyCell(this.worldToGridX(e), this.worldToGridZ(t), this.resolveAgentFootprint(n));
	}
	getGridDimensions() {
		return {
			width: this.gridWidth,
			height: this.gridHeight,
			cellSize: this.config.cellSize
		};
	}
	dispose() {
		this.lifecycleGeneration += 1, this.ready = !1, this.initialization = null, e.instance === this && (e.instance = null), this.releaseBuffers();
	}
})();
function O$8() {
	let e = new Map(), t = new Set(), n = 0, r = () => {
		n++;
		for (let e of t) e();
	};
	function i(t, n) {
		let i = Symbol(t);
		return e.set(t, {
			token: i,
			obstacles: n.map((e) => ({ ...e }))
		}), r(), () => {
			e.get(t)?.token === i && (e.delete(t), r());
		};
	}
	function a() {
		return Array.from(e.values()).flatMap((e) => e.obstacles.map((e) => ({ ...e })));
	}
	function o(e) {
		let t = 0;
		for (let n of a()) e.setBlocked(n.x, n.z, n.width, n.depth), t += 1;
		return t;
	}
	return {
		registerNavigationObstacles: i,
		getNavigationObstacles: a,
		applyRegisteredNavigationObstacles: o,
		getRevision: () => n,
		subscribe: (e) => (t.add(e), () => {
			t.delete(e);
		}),
		clear: () => {
			e.size && (e.clear(), r());
		}
	};
}
function P$1() {
	return r()?.clickNavigation ?? r$4;
}
var t$5 = (() => class {
	constructor(t = a$7) {
		this.report = t, this.handlers = new Map();
	}
	on(e, t) {
		let n = this.handlers.get(e) ?? new Set();
		return n.add(t), this.handlers.set(e, n), () => this.off(e, t);
	}
	once(e, t) {
		let n = (r) => {
			this.off(e, n), t(r);
		};
		return this.on(e, n);
	}
	off(e, t) {
		let n = this.handlers.get(e);
		n && (n.delete(t), n.size === 0 && this.handlers.delete(e));
	}
	emit(e, t) {
		let n = this.handlers.get(e);
		if (n) for (let r of Array.from(n)) try {
			r(t);
		} catch (t) {
			this.report(t, {
				source: "event-bus",
				label: e
			});
		}
	}
	clear(e) {
		if (e === void 0) {
			this.handlers.clear();
			return;
		}
		this.handlers.delete(e);
	}
})();
var Re$1 = (() => new WeakMap())();
var ze = (() => new WeakMap())();
var Be = (() => new WeakMap())();
function Ve(e) {
	typeof globalThis.reportError == "function" ? globalThis.reportError(e) : console.error("World input listener failed", e);
}
function He(e) {
	return e.composedPath?.() ?? (e.target ? [e.target] : []);
}
function Ue(e) {
	return He(e).some((e) => typeof e.closest == "function" && e.closest("input, textarea, select, [contenteditable]:not([contenteditable=\"false\"])") !== null);
}
var We$1 = (() => class {
	constructor(e) {
		this.target = e, this.scopes = new Set(), this.surfaces = new Map(), this.eventOwners = new WeakMap(), this.generation = 0, this.listening = !1, this.focus = (e) => {
			this.select(this.surfaceOwner(He(e)) ?? null), Ue(e) && this.blur();
		}, this.blur = () => {
			this.generation++;
			for (let e of this.scopes) e.releaseFocus();
		}, this.visibility = () => {
			this.target.document.hidden && this.blur();
		}, this.capture = (e) => {
			let t = e;
			if (!ze.has(t) && (Ue(t) || t.isComposing)) {
				this.blur(), this.eventOwners.set(t, {
					scope: null,
					generation: this.generation
				});
				return;
			}
			let n = this.route(t), r = this.generation;
			this.eventOwners.set(t, {
				scope: n,
				generation: r
			}), n?.deliver(t, !0, () => this.generation === r);
		}, this.bubble = (e) => {
			let t = this.eventOwners.get(e);
			t && t.scope?.deliver(e, !1, () => t.generation === this.generation);
		};
	}
	add(e) {
		this.scopes.size === 0 && (this.selected = void 0), this.scopes.add(e), this.refresh();
	}
	remove(e) {
		this.scopes.delete(e), this.selected === e && this.select(null), this.refresh();
	}
	refresh() {
		let e = Array.from(this.scopes).some((e) => e.isEnabled());
		if (e === this.listening) return;
		this.listening = e;
		let t = e ? "addEventListener" : "removeEventListener";
		for (let e of ["keydown", "keyup"]) this.target[t](e, this.capture, !0), this.target[t](e, this.bubble);
		this.target[t]("pointerdown", this.focus, !0), this.target[t]("focusin", this.focus, !0), this.target[t]("blur", this.blur), this.target.document[t]("visibilitychange", this.visibility);
	}
	select(e) {
		if (this.selected !== e) {
			this.generation++, this.selected = e;
			for (let t of this.scopes) t !== e && t.releaseFocus();
		}
	}
	owns(e, t) {
		let n = this.eventOwners.get(t);
		return n ? n.generation === this.generation && n.scope === e : this.route(t) === e;
	}
	ownsFocus(e) {
		let t = this.target.document, n = t.activeElement;
		if (n?.closest("input, textarea, select, [contenteditable]:not([contenteditable=\"false\"])")) return !1;
		for (let r = 0; r < 2; r++) {
			let i = r === 0 ? t.pointerLockElement : n;
			for (; i;) {
				let t = this.surfaces.get(i);
				if (t) return (t.size === 1 || this.selected === e) && t.has(e);
				i = i.parentElement;
			}
		}
		if (this.selected !== void 0) return this.selected === e;
		let r;
		for (let e of this.scopes) if (e.isEnabled()) {
			if (r) return !1;
			r = e;
		}
		return r === e;
	}
	surfaceOwner(e) {
		for (let t of e) {
			let e = this.surfaces.get(t);
			if (e) return e.size === 1 ? e.keys().next().value : this.selected && e.has(this.selected) ? this.selected : null;
		}
	}
	route(e) {
		let t = ze.get(e);
		if (t) return t.scope;
		let n = He(e), r = this.target.document.pointerLockElement, i = [];
		for (; r;) i.push(r), r = r.parentElement;
		n.unshift(...i);
		let a = this.surfaceOwner(n);
		if (a !== void 0) return a;
		if (this.selected !== void 0) return this.selected;
		let o = Array.from(this.scopes).filter((e) => e.isEnabled());
		return o.length === 1 ? o[0] : null;
	}
})();
var Ge = (() => class {
	constructor() {
		this.enabled = !0, this.keys = new Set(), this.blurListeners = new Set(), this.connections = new Map();
	}
	isEnabled() {
		return this.enabled;
	}
	isFocused() {
		if (!this.enabled) return !1;
		for (let { router: e } of this.connections.values()) if (e.ownsFocus(this)) return !0;
		return !1;
	}
	suspend() {
		this.enabled = !1, this.releaseFocus();
		for (let { router: e } of this.connections.values()) e.refresh();
	}
	resume() {
		this.enabled = !0;
		for (let { router: e } of this.connections.values()) e.refresh();
	}
	connect(e) {
		let t = this.connections.get(e);
		if (!t) {
			let n = Re$1.get(e) ?? new We$1(e);
			Re$1.set(e, n), t = {
				router: n,
				owners: 0
			}, this.connections.set(e, t), n.add(this);
		}
		t.owners++;
		let n = t, r = !1;
		return {
			router: n.router,
			release: () => {
				r || (r = !0, --n.owners === 0 && (this.connections.delete(e), n.router.remove(this)));
			}
		};
	}
	listen(e, t, n = !1, r = 0) {
		let i = {
			type: e,
			listener: t,
			capture: n,
			priority: r
		};
		this.keys.add(i);
		let a = typeof window < "u" ? this.connect(window) : void 0;
		return () => {
			this.keys.delete(i), a?.release();
		};
	}
	onBlur(e) {
		let t = { listener: e };
		this.blurListeners.add(t);
		let n = typeof window < "u" ? this.connect(window) : void 0;
		return () => {
			this.blurListeners.delete(t), n?.release();
		};
	}
	registerSurface(e, t = {}) {
		let n = e.ownerDocument.defaultView;
		if (!n) return () => {};
		let { router: r, release: i } = this.connect(n), a = r.surfaces.get(e);
		a || (a = new Map(), r.surfaces.set(e, a)), a.set(this, (a.get(this) ?? 0) + 1);
		let o = t.focusable ? Be.get(e) ?? {
			owners: 0,
			original: e.getAttribute("tabindex")
		} : void 0;
		o && (o.owners++ === 0 && o.original === null && e.setAttribute("tabindex", "0"), Be.set(e, o));
		let s = !1;
		return () => {
			if (s) return;
			s = !0;
			let t = a.get(this) ?? 0;
			t <= 1 ? a.delete(this) : a.set(this, t - 1), a.size === 0 && r.surfaces.delete(e), o && --o.owners === 0 && (o.original === null && e.getAttribute("tabindex") === "0" && e.removeAttribute("tabindex"), Be.delete(e)), t <= 1 && e.contains(e.ownerDocument.activeElement) && this.releaseFocus(), i();
		};
	}
	activate() {
		if (this.enabled) for (let { router: e } of this.connections.values()) e.select(this);
	}
	acceptsKeyboard(e) {
		return this.enabled && Array.from(this.connections.values()).some(({ router: t }) => t.owns(this, e));
	}
	eventSource(e) {
		return ze.get(e)?.source ?? e.code;
	}
	dispatchKey(e, t, n = "virtual") {
		if (!this.enabled || typeof window > "u") return;
		let r = /^[a-z]$/i.test(t) ? `Key${t.toUpperCase()}` : t === " " ? "Space" : t, i = new KeyboardEvent(e, {
			key: t.length === 1 ? t.toLowerCase() : t,
			code: r,
			bubbles: !0,
			cancelable: !0
		});
		ze.set(i, {
			scope: this,
			source: `${n}:${r}`
		}), window.dispatchEvent(i);
	}
	releaseFocus() {
		for (let e of [...this.blurListeners]) if (this.blurListeners.has(e)) try {
			e.listener();
		} catch (e) {
			Ve(e);
		}
	}
	deliver(e, t, n) {
		if (!(!this.enabled || e.type === "keydown" && e.defaultPrevented)) for (let r of [...this.keys].sort((e, t) => e.priority - t.priority)) {
			if (!this.enabled || !n() || t && e.defaultPrevented) return;
			if (this.keys.has(r) && r.type === e.type && r.capture === t) try {
				r.listener(e);
			} catch (e) {
				Ve(e);
			}
		}
	}
})();
function Ke() {
	return new Ge();
}
var qe;
function Je() {
	return qe ??= Ke();
}
function Ye() {
	return r()?.inputScope ?? Je();
}
function Xe(e) {
	return e.replace(/[\x00-\x1F\x7F]/g, "").trim();
}
var Ze = (() => class extends Ue$1 {
	constructor() {
		super({ metrics: !0 }), this.engineSnapshots = new WeakMap(), [
			"character",
			"vehicle",
			"airplane"
		].forEach((e) => {
			this.register(e);
		}), this.setupEngineSubscriptions();
	}
	setupEngineSubscriptions() {
		this.engines.forEach((e, t) => {
			e.subscribe(() => {
				this.notifyListeners(t);
			});
		});
	}
	buildEngine(e) {
		return new T$7(e);
	}
	registerAnimationAction(e, t, n) {
		let r = this.getEngine(e);
		if (r) {
			let e = Xe(t);
			r.registerAction(e.length > 0 ? e : t, n);
		}
	}
	registerAnimations(e, t) {
		let n = this.getEngine(e);
		n && Object.entries(t).forEach(([e, t]) => {
			if (t) {
				let r = Xe(e);
				n.registerAction(r.length > 0 ? r : e, t);
			}
		});
	}
	unregisterAnimations(e, t) {
		let n = this.getEngine(e);
		if (n) {
			if (!t) {
				n.clearActions();
				return;
			}
			Object.entries(t).forEach(([e, t]) => {
				t && n.unregisterAction(Xe(e) || e, t);
			});
		}
	}
	executeCommand(e, t) {
		switch (t.type) {
			case "play":
				t.animation && e.playAnimation(t.animation, t.duration);
				break;
			case "stop":
				e.stopAnimation();
				break;
			case "setWeight":
				t.weight !== void 0 && e.setWeight(t.weight);
				break;
			case "setSpeed":
				t.speed !== void 0 && e.setTimeScale(t.speed);
				break;
			case "setParameter":
				t.parameter && t.value !== void 0 && e.getAnimator()?.setParameter(t.parameter, t.value);
				break;
			case "trigger": t.parameter && e.getAnimator()?.setTrigger(t.parameter);
		}
	}
	createSnapshot(e) {
		let t = e.getState(), n = e.getMetrics(), r = t.actions.get(t.currentAnimation)?.timeScale ?? 1, i = this.engineSnapshots.get(e);
		return i ? (i.animatorState = e.getAnimator()?.getCurrentState() ?? null, i.currentAnimation = t.currentAnimation, i.isPlaying = t.isPlaying, i.weight = t.currentWeight, i.speed = r, i.availableAnimations = e.getAnimationList(), i.metrics.activeAnimations = n.activeAnimations, i.metrics.totalActions = n.totalActions, i.metrics.mixerTime = n.mixerTime, i.metrics.lastUpdate = n.lastUpdate) : (i = {
			animatorState: e.getAnimator()?.getCurrentState() ?? null,
			currentAnimation: t.currentAnimation,
			isPlaying: t.isPlaying,
			weight: t.currentWeight,
			speed: r,
			availableAnimations: e.getAnimationList(),
			metrics: {
				activeAnimations: n.activeAnimations,
				totalActions: n.totalActions,
				mixerTime: n.mixerTime,
				lastUpdate: n.lastUpdate
			}
		}, this.engineSnapshots.set(e, i)), i;
	}
	getMetrics(e) {
		let t = this.getEngine(e);
		return t ? t.getMetrics() : null;
	}
	update(e, t, n) {
		let r = this.getEngine(e);
		r && r.updateAnimation(t, n);
	}
	tickAnimator(e, t, n) {
		this.getEngine(e)?.updateAnimation(t, n);
	}
	acquireAnimator(e, t) {
		let n = this.getEngine(e);
		if (!n) return null;
		try {
			return n.acquireAnimator(t);
		} catch (n) {
			return i$9.error(`[AnimationBridge Error]: 애니메이터 연결 실패 ${e}/${t.id}`, n instanceof Error ? n : String(n)), null;
		}
	}
	releaseAnimator(e, t) {
		this.getEngine(e)?.releaseAnimator(t);
	}
	getAnimator(e) {
		return this.getEngine(e)?.getAnimator() ?? null;
	}
	setAnimatorParameter(e, t, n) {
		this.getEngine(e)?.getAnimator()?.setParameter(t, n);
	}
	setAnimatorTrigger(e, t) {
		this.getEngine(e)?.getAnimator()?.setTrigger(t);
	}
	onAnimatorEvent(e, t) {
		let n = this.getEngine(e);
		return n ? n.onAnimatorEvent(t) : () => void 0;
	}
	execute(e, t) {
		super.execute(e, t);
	}
	snapshot(e) {
		return super.snapshot(e) || {
			animatorState: null,
			currentAnimation: "idle",
			isPlaying: !1,
			weight: 0,
			speed: 1,
			availableAnimations: [],
			metrics: {
				activeAnimations: 0,
				totalActions: 0,
				mixerTime: 0,
				lastUpdate: 0
			}
		};
	}
})();
var Qe = (() => new Map())();
function $e(e, t) {
	Qe.set(e, t);
}
function et(e) {
	return Qe.get(e);
}
function tt(e) {
	Qe.delete(e);
}
var nt = (() => class {
	constructor() {
		this.DEFAULT_JUMP_FORCE = 12, this.DEFAULT_MAX_SPEED = 10, this.DEFAULT_ACCELERATION = 5, this.GROUND_THRESHOLD = .1;
	}
	calculateMovementForce(e, t, n, r) {
		let { maxSpeed: i, acceleration: a } = n, o = r ?? new n$4.Vector3(), s = e.x * e.x + e.y * e.y + e.z * e.z;
		if (s > 0) {
			let t = 1 / Math.sqrt(s) * i;
			o.set(e.x * t, e.y * t, e.z * t);
		} else o.set(0, 0, 0);
		return o.sub(t), o.multiplyScalar(a), o;
	}
	calculateJumpForce(e, t = this.DEFAULT_JUMP_FORCE, n, r) {
		let i = r ?? new n$4.Vector3(0, 0, 0);
		if (!e) return i.set(0, 0, 0);
		return i.set(0, t * (n?.isJumping ? 1.5 : 1), 0);
	}
	calculateGroundState(e, t) {
		return Math.abs(t.y) < this.GROUND_THRESHOLD && e.y < this.GROUND_THRESHOLD;
	}
	calculateSpeed(e) {
		return Math.sqrt(e.x * e.x + e.z * e.z);
	}
	calculateDirection(e, t, n) {
		return (n ?? new n$4.Vector3()).subVectors(t, e).normalize();
	}
	applyDamping(e, t = .95, n) {
		return (n ?? new n$4.Vector3()).copy(e).multiplyScalar(t);
	}
	limitVelocity(e, t) {
		let n = this.calculateSpeed(e);
		if (n > t) {
			let r = t / n;
			e.x *= r, e.z *= r;
		}
		return e;
	}
	calculateRotationToTarget(e, t) {
		let n = t.x - e.x, r = t.z - e.z;
		return Math.atan2(n, r);
	}
	smoothRotation(e, t, n = .1) {
		let r = t - e;
		for (; r > Math.PI;) r -= 2 * Math.PI;
		for (; r < -Math.PI;) r += 2 * Math.PI;
		return e + r * n;
	}
	calculateMetrics(e, t, n, r) {
		let i = this.calculateSpeed(e), a = this.calculateSpeed(t), o = r + i * n;
		return {
			currentSpeed: i,
			averageSpeed: o / (n * 1e3),
			totalDistance: o,
			frameTime: n,
			isAccelerating: i > a
		};
	}
	getDefaultConfig() {
		return {
			maxSpeed: this.DEFAULT_MAX_SPEED,
			acceleration: this.DEFAULT_ACCELERATION,
			jumpForce: this.DEFAULT_JUMP_FORCE
		};
	}
})();
var rt$1 = (() => .1)();
function it$1(e) {
	return typeof e == "object" && !!e;
}
function at$1(e) {
	return it$1(e) && e.isVector3 === !0 && typeof e.x == "number" && typeof e.y == "number" && typeof e.z == "number";
}
function ot$1(e) {
	return e === "XYZ" || e === "YZX" || e === "ZXY" || e === "XZY" || e === "YXZ" || e === "ZYX";
}
function st$1(e) {
	return it$1(e) && e.isEuler === !0 && typeof e.x == "number" && typeof e.y == "number" && typeof e.z == "number" && ot$1(e.order);
}
function ct$1(e) {
	return at$1(e) ? new n$4.Vector3(e.x, e.y, e.z) : new n$4.Vector3();
}
function lt$1(e) {
	return st$1(e) ? new n$4.Euler(e.x, e.y, e.z, e.order) : new n$4.Euler();
}
function I$4(e, t, n) {
	return e && t in e ? e[t] : n;
}
function ut$1(e) {
	let t = e ? { ...e } : void 0, n = ct$1(t?.position), r = ct$1(t?.velocity), i = lt$1(t?.rotation), a = ct$1(t?.direction), o = I$4(t, "isGrounded", !1), s = I$4(t, "isMoving", !1), c = I$4(t, "speed", 0);
	return () => ({
		...t,
		position: new n$4.Vector3(n.x, n.y, n.z),
		velocity: new n$4.Vector3(r.x, r.y, r.z),
		rotation: new n$4.Euler(i.x, i.y, i.z, i.order),
		isGrounded: o,
		isMoving: s,
		speed: c,
		direction: new n$4.Vector3(a.x, a.y, a.z),
		lastUpdate: 0
	});
}
function dt$1(e) {
	let t = e ? { ...e } : void 0, n = ct$1(t?.lastPosition), r = I$4(t, "currentSpeed", 0), i = I$4(t, "averageSpeed", 0), a = I$4(t, "totalDistance", 0), o = I$4(t, "physicsTime", 0), s = I$4(t, "isAccelerating", !1), c = I$4(t, "groundContact", !1);
	return () => ({
		...t,
		currentSpeed: r,
		averageSpeed: i,
		totalDistance: a,
		frameTime: 0,
		physicsTime: o,
		lastPosition: new n$4.Vector3(n.x, n.y, n.z),
		isAccelerating: s,
		groundContact: c
	});
}
function ft$1(e) {
	let t = e;
	return t.rigidBody !== void 0 && t.activeState !== void 0 && t.gameStates !== void 0;
}
var pt$1 = (() => class extends u$6 {
	constructor(e) {
		super(ut$1(e.initialState), dt$1(e.initialMetrics), e), this.motionService = new nt(), this.temp = {
			position: new n$4.Vector3(),
			velocity: new n$4.Vector3(),
			rotation: new n$4.Euler()
		}, this.tempQuaternion = new n$4.Quaternion(), this.tempForce = new n$4.Vector3(), this.tempPlanar = new n$4.Vector3();
	}
	performUpdate(e) {
		if (!e.rigidBody) return;
		let { position: t, velocity: n, rotation: r } = this.extractPhysicsState(e.rigidBody);
		this.updatePosition(t, e.activeState), this.updateVelocity(n, e.activeState, e.gameStates), this.updateRotation(r, e.activeState);
	}
	createUpdateArgs(e) {
		if (ft$1(e)) return e;
		throw Error("MotionSystem requires explicit motion update args.");
	}
	updateMetrics(e) {
		let t = this.metrics.currentSpeed;
		this.calculateSpeed(), this.state.isAccelerating = this.metrics.currentSpeed > t, this.metrics.averageSpeed = this.metrics.totalDistance / (this.state.lastUpdate / 1e3 || 1);
	}
	extractPhysicsState(e) {
		let t = e.translation();
		this.temp.position.set(t.x, t.y, t.z);
		let n = e.linvel();
		this.temp.velocity.set(n.x, n.y, n.z);
		let r = e.rotation();
		return this.tempQuaternion.set(r.x, r.y, r.z, r.w), this.temp.rotation.setFromQuaternion(this.tempQuaternion), this.temp;
	}
	updatePosition(e, t) {
		this.metrics.lastPosition.copy(this.state.position), this.state.position.copy(e), this.copyVector3(t.position, e);
	}
	updateVelocity(e, t, n) {
		this.state.velocity.copy(e), this.state.speed = e.length(), this.updateStateIfChanged("isMoving", this.state.speed > rt$1, () => {
			n.isMoving = this.state.isMoving, n.isNotMoving = !this.state.isMoving;
		}), this.copyVector3(t.velocity, e);
	}
	updateRotation(e, t) {
		this.state.rotation.copy(e), t.euler.copy(e);
	}
	syncFromBody(e, t, n) {
		this.metrics.lastPosition.copy(this.state.position), this.state.position.copy(e), this.state.velocity.copy(t), this.state.speed = t.length(), this.state.isMoving = this.state.speed > rt$1, this.state.isGrounded = n, this.metrics.groundContact = n, this.metrics.currentSpeed = this.state.speed;
	}
	setGrounded(e, t, n) {
		this.state.isGrounded = e, this.metrics.groundContact = e, t.isGround = e, n.isOnTheGround = e;
	}
	calculateSpeed() {
		let e = this.state.position.distanceTo(this.metrics.lastPosition);
		this.metrics.totalDistance += e, this.metrics.currentSpeed = this.motionService.calculateSpeed(this.state.velocity);
	}
	calculateJump(e, t) {
		return this.motionService.calculateJumpForce(this.state.isGrounded, e.jumpSpeed, t);
	}
	applyForce(e, t, n = this.motionService.getDefaultConfig(), r = !1) {
		let i = r ? this.tempPlanar.set(e.x, 0, e.z) : e, a = this.motionService.calculateMovementForce(i, this.state.velocity, n, this.tempForce);
		r && (a.y = 0), t.applyImpulse(a, !0);
	}
	onDispose() {
		this.metrics.lastPosition.set(0, 0, 0);
	}
	copyVector3(e, t) {
		e.set(t.x, t.y, t.z);
	}
	updateStateIfChanged(e, t, n) {
		return this.state[e] !== t && (this.state[e] = t, n?.(), !0);
	}
})();
var mt$1 = (() => .25)();
var ht$1 = (() => new n$4.Vector3(0, 1, 0))();
function gt$1() {
	return {
		canRide: !1,
		isRiding: !1,
		isJumping: !1,
		isFalling: !1,
		isMoving: !1,
		isRunning: !1,
		isNotMoving: !0,
		isNotRunning: !0,
		isOnTheGround: !0
	};
}
var _t$1 = (() => class extends Ue$1 {
	constructor() {
		super({ eventLog: !0 }), this.tempQuaternion = new n$4.Quaternion(), this.commandGameStates = gt$1(), this.syncPosition = new n$4.Vector3(), this.syncVelocity = new n$4.Vector3(), this.playerEntityId = null;
	}
	createEmptySnapshot(e) {
		return {
			type: e,
			position: new n$4.Vector3(),
			velocity: new n$4.Vector3(),
			rotation: new n$4.Euler(),
			isGrounded: !1,
			isMoving: !1,
			speed: 0,
			metrics: {
				currentSpeed: 0,
				averageSpeed: 0,
				totalDistance: 0,
				frameTime: 0,
				isAccelerating: !1
			},
			config: {
				maxSpeed: 10,
				acceleration: 5,
				jumpForce: 12
			}
		};
	}
	getOrCreateSnapshot(e, t) {
		let n = this.getCachedSnapshot(e);
		if (n) return n;
		let r = this.createEmptySnapshot(t);
		return this.cacheSnapshot(e, r), r;
	}
	buildEngine(e, t, n) {
		if (!t || !n) return null;
		let r = new pt$1({ type: t });
		return {
			system: r,
			rigidBody: n,
			type: t,
			dispose: () => r.dispose()
		};
	}
	executeCommand(e, t, n) {
		let { system: r, rigidBody: i } = e;
		switch (t.type) {
			case "move":
				if (t.data?.movement) {
					this.syncEntity(e, n);
					let a = this.getOrCreateSnapshot(n, e.type).config;
					r.applyForce(t.data.movement, i, a, e.type !== "airplane");
				}
				break;
			case "jump": {
				this.syncEntity(e, n);
				let t = this.getOrCreateSnapshot(n, e.type).config.jumpForce, a = r.calculateJump({ jumpSpeed: t }, this.commandGameStates);
				if (a.y > 0) {
					let e = i.linvel();
					i.setLinvel({
						x: e.x,
						y: a.y,
						z: e.z
					}, !0);
				}
				break;
			}
			case "turn": {
				let e = t.data?.direction;
				if (typeof e != "number" || !Number.isFinite(e)) break;
				i.setRotation(this.tempQuaternion.setFromAxisAngle(ht$1, e), !0);
				break;
			}
			case "stop":
				let a = i.linvel();
				i.setLinvel({
					x: 0,
					y: a.y,
					z: 0
				}, !0);
				break;
			case "reset":
				r.reset(), $e(n, !1), i.setTranslation({
					x: 0,
					y: 0,
					z: 0
				}, !0), i.setLinvel({
					x: 0,
					y: 0,
					z: 0
				}, !0);
				break;
			case "setConfig": {
				let r = t.data?.config;
				if (!r) break;
				let i = this.getOrCreateSnapshot(n, e.type);
				Object.assign(i.config, r);
				break;
			}
		}
	}
	createSnapshot(e, t) {
		let { system: n, rigidBody: r, type: i } = e, a = this.getOrCreateSnapshot(t, i);
		a.type = i;
		let o = r.translation();
		a.position.set(o.x, o.y, o.z);
		let s = r.linvel();
		a.velocity.set(s.x, s.y, s.z);
		let c = r.rotation();
		this.tempQuaternion.set(c.x, c.y, c.z, c.w), a.rotation.setFromQuaternion(this.tempQuaternion), n.syncFromBody(a.position, a.velocity, this.resolveGrounded(t, s.y));
		let l = n.getState();
		a.isGrounded = l.isGrounded, a.isMoving = l.isMoving, a.speed = l.speed;
		let u = n.getMetrics();
		return a.metrics.currentSpeed = u.currentSpeed, a.metrics.averageSpeed = u.averageSpeed, a.metrics.totalDistance = u.totalDistance, a.metrics.frameTime = u.frameTime, a.metrics.isAccelerating = u.isAccelerating, this.cacheSnapshot(t, a), a;
	}
	reportGrounded(e, t) {
		$e(e, t);
	}
	resolveGrounded(e, t) {
		return et(e) ?? Math.abs(t) < mt$1;
	}
	syncEntity(e, t) {
		let n = e.rigidBody.translation(), r = e.rigidBody.linvel();
		this.syncPosition.set(n.x, n.y, n.z), this.syncVelocity.set(r.x, r.y, r.z), e.system.syncFromBody(this.syncPosition, this.syncVelocity, this.resolveGrounded(t, r.y));
	}
	setPlayerEntity(e) {
		this.playerEntityId = e;
	}
	getPlayerEntityId() {
		return this.playerEntityId !== null && this.engines.has(this.playerEntityId) ? this.playerEntityId : null;
	}
	unregister(e) {
		super.unregister(e), tt(e), this.playerEntityId === e && (this.playerEntityId = null);
	}
	getActiveEntities() {
		return Array.from(this.engines.keys());
	}
	getRigidBody(e) {
		return this.getEngine(e)?.rigidBody;
	}
})();
var vt = (() => [
	"off",
	"auto",
	"spring",
	"summer",
	"autumn",
	"winter"
])();
var z$2 = (() => Object.freeze({
	GRID_CELL_SIZE: 4,
	SNAP_GRID_SIZE: 4,
	OBJECT_SNAP_SIZE: 1,
	HEIGHT_STEP: 1,
	TILE_MULTIPLIERS: Object.freeze({
		SMALL: 1,
		MEDIUM: 2,
		LARGE: 3,
		HUGE: 4
	}),
	WALL_SIZES: Object.freeze({
		WIDTH: 4,
		HEIGHT: 4,
		THICKNESS: .5,
		MIN_LENGTH: .5,
		MAX_LENGTH: 10
	}),
	GRID_DIVISIONS: 25,
	DEFAULT_GRID_SIZE: 100
}))();
var { GRID_CELL_SIZE: B$2, HEIGHT_STEP: Ht } = (() => z$2)();
var V$3 = (() => ((e) => Math.abs(e) < 1e-9 ? 0 : e))();
var H$4 = (() => ((e) => Math.max(1, Math.round(e || 1))))();
var Ut$1 = (() => ((e) => H$4(e.size) * B$2))();
function U$4(e) {
	let { WIDTH: t, HEIGHT: n, THICKNESS: r } = z$2.WALL_SIZES, i = e.rotation.y;
	return {
		center: [
			e.position.x + V$3(Math.sin(i)) * t / 2,
			e.position.y + n / 2,
			e.position.z + V$3(Math.cos(i)) * t / 2
		],
		half: [
			t / 2,
			n / 2,
			r / 2
		],
		rotationY: i
	};
}
function W$4(e) {
	let { center: t } = U$4(e), n = (e) => Math.round(e / B$2) || 0, r = Math.round(e.position.y / Ht) || 0;
	return Math.abs(Math.cos(e.rotation.y)) > Math.SQRT1_2 ? {
		x: n(t[0]),
		z: n(t[2] + B$2 / 2),
		level: r,
		side: "north"
	} : {
		x: n(t[0] + B$2 / 2),
		z: n(t[2]),
		level: r,
		side: "west"
	};
}
function Wt$1(e, t) {
	let n = H$4(t) % 2 == 0 ? B$2 / 2 : 0, r = (e) => Math.ceil((e - n) / B$2 - .5) * B$2 + n;
	return {
		...e,
		x: r(e.x),
		z: r(e.z)
	};
}
var Zt = (() => Object.freeze({
	cellSize: 4,
	heightStep: 1,
	origin: "center"
}))();
var Qt = (() => class {
	constructor(e = {}) {
		this.id = e.id ?? "square", this.spec = {
			...Zt,
			...e.spec
		};
	}
	toWorld(e) {
		let t = this.spec.origin === "center" ? 0 : this.spec.cellSize / 2;
		return {
			x: e.x * this.spec.cellSize + t,
			y: e.level * this.spec.heightStep,
			z: e.z * this.spec.cellSize + t
		};
	}
	fromWorld(e) {
		let t = this.spec.origin === "center" ? 0 : this.spec.cellSize / 2;
		return {
			x: Math.round((e.x - t) / this.spec.cellSize),
			z: Math.round((e.z - t) / this.spec.cellSize),
			level: Math.round(e.y / this.spec.heightStep)
		};
	}
	getNeighbors(e) {
		return [
			{
				x: e.x,
				z: e.z - 1,
				level: e.level
			},
			{
				x: e.x + 1,
				z: e.z,
				level: e.level
			},
			{
				x: e.x,
				z: e.z + 1,
				level: e.level
			},
			{
				x: e.x - 1,
				z: e.z,
				level: e.level
			}
		];
	}
	equals(e, t) {
		return e.x === t.x && e.z === t.z && e.level === t.level;
	}
	key(e) {
		return `${e.x}:${e.z}:${e.level}`;
	}
	edgeToWorld(e) {
		let t = this.toWorld(e), n = this.spec.cellSize / 2;
		switch (e.side) {
			case "north": return {
				...t,
				z: t.z - n
			};
			case "east": return {
				...t,
				x: t.x + n
			};
			case "south": return {
				...t,
				z: t.z + n
			};
			case "west": return {
				...t,
				x: t.x - n
			};
		}
	}
	edgeKey(e) {
		return `${e.x}:${e.z}:${e.level}:${e.side}`;
	}
	cornerToWorld(e) {
		let t = this.toWorld(e), n = this.spec.cellSize / 2;
		return {
			x: t.x - n,
			y: t.y,
			z: t.z - n
		};
	}
	cornerKey(e) {
		return `${e.x}:${e.z}:${e.level}`;
	}
})();
var $t = (() => (() => ({ ok: !0 })))();
var en = (() => ((e, t) => {
	let n = {
		ok: !1,
		reason: e
	};
	return t !== void 0 && (n.ruleId = t), n;
}))();
function tn() {
	return {
		id: "no-overlap",
		test(e) {
			let t = e.request.footprint?.coords ?? [e.request.coord];
			for (let n of t) if (e.getOccupants(n).filter((t) => t.id !== e.request.subject.id).length > 0) return en("Target coordinate is already occupied.", "no-overlap");
			return $t();
		}
	};
}
var nn$1 = (() => class extends Error {
	constructor(e) {
		super(e.reason ?? "Placement request was rejected."), this.name = "PlacementRejectedError", this.result = e;
	}
})();
var rn$1 = (() => class extends Error {
	constructor(e) {
		super(`Placement entry "${e}" does not exist.`), this.name = "MissingPlacementEntryError";
	}
})();
var an$1 = (() => class {
	constructor(e) {
		this.entries = new Map(), this.occupied = new Map(), this.adapter = e.adapter, this.rules = [...e.rules ?? []];
	}
	use(e) {
		this.rules.push(e);
	}
	canPlace(e) {
		let t = {
			request: e,
			entries: this.entries,
			adapter: this.adapter,
			getOccupants: (e) => this.getOccupants(e)
		};
		for (let e of this.rules) {
			let n = e.test(t);
			if (!n.ok) return n.ruleId === void 0 ? {
				...n,
				ruleId: e.id
			} : n;
		}
		return $t();
	}
	place(e) {
		let t = this.canPlace(e);
		if (!t.ok) throw new nn$1(t);
		let n = this.toEntry(e), r = this.entries.get(n.id);
		r && this.unindex(r), this.entries.set(n.id, n), this.index(n);
		let i = {
			type: "place",
			after: n
		};
		return r && (i.before = r), i;
	}
	remove(e) {
		let t = this.entries.get(e);
		if (!t) throw new rn$1(e);
		return this.unindex(t), this.entries.delete(e), {
			type: "remove",
			before: t
		};
	}
	move(e, t, n) {
		let r = this.requireEntry(e), i = {
			subject: r.subject,
			coord: t,
			footprint: n ?? this.moveFootprint(r, t)
		};
		r.rotation !== void 0 && (i.rotation = r.rotation);
		let a = this.canPlace(i);
		if (!a.ok) throw new nn$1(a);
		let o = this.toEntry(i);
		return this.unindex(r), this.entries.set(e, o), this.index(o), {
			type: "move",
			before: r,
			after: o
		};
	}
	rotate(e, t) {
		let n = this.requireEntry(e), r = {
			...n,
			rotation: t
		};
		return this.entries.set(e, r), {
			type: "rotate",
			before: n,
			after: r
		};
	}
	get(e) {
		return this.entries.get(e);
	}
	list() {
		return Array.from(this.entries.values());
	}
	getOccupants(e) {
		let t = this.occupied.get(this.adapter.key(e));
		return t ? Array.from(t).map((e) => this.entries.get(e)).filter((e) => e !== void 0) : [];
	}
	clear() {
		this.entries.clear(), this.occupied.clear();
	}
	toEntry(e) {
		let t = {
			id: e.subject.id,
			subject: e.subject,
			coord: e.coord,
			footprint: e.footprint ?? {
				kind: "cell",
				coords: [e.coord]
			}
		};
		return e.rotation !== void 0 && (t.rotation = e.rotation), t;
	}
	requireEntry(e) {
		let t = this.entries.get(e);
		if (!t) throw new rn$1(e);
		return t;
	}
	index(e) {
		for (let t of this.getFootprintCoords(e)) {
			let n = this.adapter.key(t), r = this.occupied.get(n) ?? new Set();
			r.add(e.id), this.occupied.set(n, r);
		}
	}
	unindex(e) {
		for (let t of this.getFootprintCoords(e)) {
			let n = this.adapter.key(t), r = this.occupied.get(n);
			r && (r.delete(e.id), r.size === 0 && this.occupied.delete(n));
		}
	}
	getFootprintCoords(e) {
		return e.footprint.coords ?? [e.coord];
	}
	moveFootprint(e, t) {
		let n = e.footprint.coords;
		return n !== void 0 && n.length === 1 && n[0] !== void 0 && this.adapter.equals(n[0], e.coord) ? {
			...e.footprint,
			coords: [t]
		} : e.footprint;
	}
})();
function on$1(e) {
	return new an$1(e);
}
var sn$1 = (() => 65536)();
function cn$1(e, t, n = 1) {
	let r = e * t * n;
	if (!Number.isSafeInteger(r) || r < 1 || r > sn$1) throw RangeError("Building operation exceeds the supported cell count");
}
function ln$1(e, t, n, r) {
	if (!Number.isSafeInteger(e) || !Number.isSafeInteger(t) || !Number.isSafeInteger(n) || !Number.isSafeInteger(r) || e > t || n > r || !Number.isSafeInteger(K$5(Math.max(Math.abs(e), Math.abs(t)), Math.max(Math.abs(n), Math.abs(r))))) throw RangeError("Invalid building cell range");
	cn$1(t - e + 1, r - n + 1);
}
var G$3 = (() => new Qt({
	id: "building-square",
	spec: {
		cellSize: z$2.GRID_CELL_SIZE,
		heightStep: z$2.HEIGHT_STEP,
		origin: "center"
	}
}))();
var un$1 = (() => ((e) => e >= 0 ? e * 2 : -e * 2 - 1))();
var K$5 = (() => ((e, t) => {
	let n = un$1(e), r = un$1(t), i = n + r;
	return i * (i + 1) / 2 + r;
}))();
var dn$1 = (() => ((e) => ({
	...e,
	x: Math.round(e.x / z$2.SNAP_GRID_SIZE) * z$2.SNAP_GRID_SIZE,
	z: Math.round(e.z / z$2.SNAP_GRID_SIZE) * z$2.SNAP_GRID_SIZE
})))();
var fn$1 = (() => ((e) => G$3.fromWorld(e)))();
var pn = (() => ((e) => G$3.toWorld(e)))();
var hn$1 = (() => ((e) => {
	switch (e) {
		case "north":
		case "south": return 0;
		case "east":
		case "west": return Math.PI / 2;
	}
}))();
var gn = (() => ((e) => {
	let t = G$3.edgeToWorld(e), n = hn$1(e.side), r = z$2.WALL_SIZES.WIDTH / 2, i = {
		x: Math.sin(n),
		z: Math.cos(n)
	};
	return {
		position: {
			x: yn$1(t.x - i.x * r),
			y: t.y,
			z: yn$1(t.z - i.z * r)
		},
		rotationY: n
	};
}))();
var _n$1 = (() => ((e, t) => W$4({
	position: e,
	rotation: {
		x: 0,
		y: t,
		z: 0
	}
})))();
var yn$1 = (() => ((e) => Object.is(e, -0) || Math.abs(e) < 1e-10 ? 0 : Number(e.toFixed(10))))();
var q = (() => ((e) => fn$1(e)))();
var xn = (() => ((e, t = 1) => {
	let n = Math.max(1, Math.round(t));
	cn$1(n, n);
	let r = -Math.floor(n / 2), i = [];
	for (let t = 0; t < n; t++) for (let a = 0; a < n; a++) i.push({
		x: e.x + r + t,
		z: e.z + r + a,
		level: e.level
	});
	return i;
}))();
var Cn$1 = (() => ((e, t = {}) => {
	let n = Math.max(1, Math.round(t.x ?? 1)), r = Math.max(1, Math.round(t.y ?? 1)), i = Math.max(1, Math.round(t.z ?? 1));
	cn$1(n, i, r);
	let a = [];
	for (let t = 0; t < n; t++) for (let n = 0; n < r; n++) for (let r = 0; r < i; r++) a.push({
		x: e.x + t,
		z: e.z + r,
		level: e.level + n
	});
	return a;
}))();
var wn$1 = (() => ({
	id: "building-placement",
	toWorld(e) {
		return e.kind === "cell" ? G$3.toWorld(e.cell) : G$3.edgeToWorld(e.edge);
	},
	fromWorld(e) {
		return {
			kind: "cell",
			cell: G$3.fromWorld(e)
		};
	},
	getNeighbors(e) {
		return e.kind === "edge" ? [e] : G$3.getNeighbors(e.cell).map((e) => ({
			kind: "cell",
			cell: e
		}));
	},
	equals(e, t) {
		return this.key(e) === this.key(t);
	},
	key(e) {
		return e.kind === "cell" ? `cell:${G$3.key(e.cell)}` : `edge:${G$3.edgeKey(e.edge)}`;
	}
}))();
var Tn$1 = (() => ((e) => e.footprint ?? xn(e.cell ?? q(e.position), e.size || 1)))();
var En$1 = (() => ((e) => {
	let t = Wt$1(e.position, e.size), n = e.cell ?? q(t);
	return {
		...e,
		position: t,
		cell: n,
		footprint: e.footprint ?? xn(n, e.size || 1)
	};
}))();
var Dn = (() => ((e) => {
	let t = e.cell ?? q(e.position), n = Tn$1(e), r = {
		id: e.id,
		subject: {
			id: e.id,
			type: "tile",
			tags: [
				"building",
				"tile",
				`shape:${e.shape ?? "box"}`,
				...e.objectType && e.objectType !== "none" ? [`terrain:${e.objectType}`] : []
			]
		},
		coord: {
			kind: "cell",
			cell: t
		},
		footprint: {
			kind: "cell",
			coords: n.map((e) => ({
				kind: "cell",
				cell: e
			}))
		}
	};
	return e.rotation !== void 0 && (r.rotation = e.rotation), r;
}))();
var On = (() => ((e) => {
	let t = e.edge ?? _n$1(e.position, e.rotation.y);
	return {
		id: e.id,
		subject: {
			id: e.id,
			type: "wall",
			tags: [
				"building",
				"wall",
				`side:${t.side}`
			]
		},
		coord: {
			kind: "edge",
			edge: t
		},
		footprint: {
			kind: "edge",
			coords: [{
				kind: "edge",
				edge: t
			}]
		},
		rotation: e.rotation.y
	};
}))();
var kn$1 = (() => ((e) => Cn$1(e.cell ?? q(e.position), e.size)))();
var An$1 = (() => ((e) => {
	let t = e.cell ?? q(e.position), n = kn$1(e);
	return {
		id: e.id,
		subject: {
			id: e.id,
			type: "block",
			tags: [
				"building",
				"block",
				...e.materialId ? [`material:${e.materialId}`] : [],
				...e.tags ?? []
			]
		},
		coord: {
			kind: "cell",
			cell: t
		},
		footprint: {
			kind: "volume",
			coords: n.map((e) => ({
				kind: "cell",
				cell: e
			}))
		}
	};
}))();
var jn$1 = (() => ((e) => e.tiles.map(Dn)))();
var Mn$1 = (() => ((e) => e.walls.map(On)))();
var Nn$1 = (() => ((e, t, n = []) => [
	...Array.from(e).flatMap(jn$1),
	...Array.from(t).flatMap(Mn$1),
	...Array.from(n).map(An$1)
]))();
var Pn$1 = (() => ((e = [], t = [], n = {}) => {
	let r = [...n.includeNoOverlapRule === !1 ? [] : [tn()], ...n.rules ?? []], i = on$1({
		adapter: wn$1,
		rules: []
	});
	for (let r of Nn$1(e, t, n.blocks ?? [])) {
		let e = {
			subject: r.subject,
			coord: r.coord,
			footprint: r.footprint
		};
		i.place(r.rotation === void 0 ? e : {
			...e,
			rotation: r.rotation
		});
	}
	for (let e of r) i.use(e);
	return i;
}))();
var Fn$1 = (() => ((e, t, n) => {
	let r = t.get(n);
	if (r) {
		for (let t of r) {
			let r = e.get(t);
			r && (r.delete(n), r.size === 0 && e.delete(t));
		}
		t.delete(n);
	}
}))();
var Ln$1 = (() => ((e, t, n, r, i) => {
	if (!Number.isFinite(i) || i <= 0) throw RangeError("Invalid building cell size");
	let a = Math.floor(e / i), o = Math.floor(t / i), s = Math.floor(n / i), c = Math.floor(r / i);
	ln$1(a, o, s, c);
	let l = [];
	for (let e = a; e <= o; e++) for (let t = s; t <= c; t++) l.push(K$5(e, t));
	return l;
}))();
var Rn$1 = (() => ((e, t, n, r) => {
	for (let t of r) {
		let r = e.get(t);
		r || (r = new Set(), e.set(t, r)), r.add(n);
	}
	t.set(n, r);
}))();
var zn$1 = (() => ((e, t, n, r, i, a) => {
	if (!Number.isFinite(a) || a <= 0) throw RangeError("Invalid building cell size");
	let o = Math.floor(t / a), s = Math.floor(n / a), c = Math.floor(r / a), l = Math.floor(i / a);
	ln$1(o, s, c, l);
	let u = new Set();
	for (let t = o; t <= s; t++) for (let n = c; n <= l; n++) {
		let r = e.get(K$5(t, n));
		if (r) for (let e of r) u.add(e);
	}
	return u;
}))();
var Bn$1 = (() => ((e) => z$2.GRID_CELL_SIZE * e / 2))();
var Vn$1 = (() => ((e, t) => Math.abs(e.x - t.x) < e.halfSize + t.halfSize - .1 && Math.abs(e.z - t.z) < e.halfSize + t.halfSize - .1))();
var Hn$1 = (() => ((e, t, n, r) => e < r - .1 && t > n + .1))();
var Un$1 = (() => ((e, t, n = 1, r = !1) => {
	let i = z$2.GRID_CELL_SIZE, a = Math.max(1, Math.round(n)) * i, o = a * .5, s = r ? t.x - i * .5 : t.x - o, c = r ? s + a : t.x + o, l = r ? t.z - i * .5 : t.z - o, u = r ? l + a : t.z + o, d = 0;
	for (let t of e) {
		let e = Math.max(1, Math.round(t.size?.x ?? 1)) * i, n = Math.max(1, Math.round(t.size?.z ?? 1)) * i, r = Math.max(1, Math.round(t.size?.y ?? 1)) * z$2.HEIGHT_STEP, a = t.position.x - i * .5, o = a + e, f = t.position.z - i * .5, p = f + n;
		if (!Hn$1(s, c, a, o) || !Hn$1(l, u, f, p)) continue;
		let m = t.position.y + r;
		m > d && (d = m);
	}
	return d;
}))();
var Gn$1 = (() => ((e, t, n, r) => {
	let i = z$2.GRID_CELL_SIZE, a = Bn$1(r), o = zn$1(e, n.x - a, n.x + a, n.z - a, n.z + a, i), s = 0;
	for (let e of o) {
		let r = t.get(e);
		if (!r || !Vn$1({
			x: n.x,
			z: n.z,
			halfSize: a
		}, r)) continue;
		let i = (r.y ?? 0) + z$2.HEIGHT_STEP;
		i > s && (s = i);
	}
	return s;
}))();
var Kn$1 = (() => ((e, t, n, r, i, a = !1) => Math.max(Gn$1(e, t, r, i), Un$1(n, r, i, a))))();
var J$2 = (() => .5)();
var qn = (() => ((e, t, n, r) => {
	let i = (e) => Math.abs(Math.cos(e)) > Math.SQRT1_2, [a, , o] = U$4({
		position: n,
		rotation: {
			x: 0,
			y: r,
			z: 0
		}
	}).center, s = zn$1(e, a - J$2, a + J$2, o - J$2, o + J$2, 1);
	for (let e of s) {
		let n = t.get(e);
		if (!n) continue;
		let [s, , c] = U$4({
			position: {
				x: n.x,
				y: 0,
				z: n.z
			},
			rotation: {
				x: 0,
				y: n.rotY,
				z: 0
			}
		}).center;
		if (Math.abs(s - a) < .5 && Math.abs(c - o) < .5 && i(n.rotY) === i(r)) return !0;
	}
	return !1;
}))();
function Jn$1(e, t, n, r) {
	e.tileCategories.has(t) || e.tileCategories.set(t, {
		id: t,
		name: n,
		description: r,
		tileGroupIds: []
	});
}
function Yn$1(e, t, n) {
	let r = e.tileCategories.get(t);
	r && !r.tileGroupIds.includes(n) && e.tileCategories.set(t, {
		...r,
		tileGroupIds: [...r.tileGroupIds, n]
	});
}
function Xn$1(e, t, n, r) {
	e.wallCategories.has(t) || e.wallCategories.set(t, {
		id: t,
		name: n,
		description: r,
		wallGroupIds: []
	});
}
function Zn$1(e, t, n) {
	let r = e.wallCategories.get(t);
	r && !r.wallGroupIds.includes(n) && e.wallCategories.set(t, {
		...r,
		wallGroupIds: [...r.wallGroupIds, n]
	});
}
function Qn$1(e, t, n = !1) {
	let r = `tile-${t.id}`, i = `${t.id}-floor`;
	return Jn$1(e, t.categoryId, t.categoryName, `${t.categoryName} 바닥 프리셋`), Yn$1(e, t.categoryId, i), (!n || !e.meshes.has(r)) && e.meshes.set(r, {
		id: r,
		color: t.color,
		material: t.material ?? "STANDARD",
		roughness: t.roughness ?? .65,
		metalness: t.metalness ?? .02,
		...t.opacity === void 0 ? {} : { opacity: t.opacity },
		...t.transparent === void 0 ? {} : { transparent: t.transparent },
		...t.mapTextureUrl ? {
			mapTextureUrl: t.mapTextureUrl,
			textureUrl: t.mapTextureUrl
		} : {}
	}), e.tileGroups.has(i) || e.tileGroups.set(i, {
		id: i,
		name: t.labelKo,
		floorMeshId: r,
		tiles: []
	}), i;
}
function $n$1(e, t) {
	let n = `wall-${t.id}-exterior`, r = `wall-${t.id}-interior`, i = `wall-${t.id}-side`, a = `${t.id}-walls`;
	Xn$1(e, t.categoryId, t.categoryName, `${t.categoryName} 벽 프리셋`), Zn$1(e, t.categoryId, a);
	let o = {
		material: "STANDARD",
		metalness: t.metalness ?? .02
	};
	return e.meshes.set(n, {
		id: n,
		color: t.exteriorColor,
		...o,
		roughness: t.roughness ?? .78
	}), e.meshes.set(r, {
		id: r,
		color: t.interiorColor,
		...o,
		roughness: t.roughness ?? .78
	}), e.meshes.set(i, {
		id: i,
		color: t.sideColor,
		...o,
		roughness: t.roughness ?? .82
	}), e.wallGroups.has(a) || e.wallGroups.set(a, {
		id: a,
		name: t.labelKo,
		frontMeshId: n,
		backMeshId: r,
		sideMeshId: i,
		defaultWallKind: t.defaultKind,
		walls: []
	}), a;
}
var er$1 = (() => [
	{
		id: "interior-walls",
		name: "실내 벽",
		description: "실내 공간에 사용하는 벽",
		wallGroupIds: ["plaster-walls", "painted-walls"]
	},
	{
		id: "exterior-walls",
		name: "외벽",
		description: "건물 외부에 사용하는 벽",
		wallGroupIds: ["brick-walls", "concrete-walls"]
	},
	{
		id: "special-walls",
		name: "특수 벽",
		description: "유리와 특수 재질의 벽",
		wallGroupIds: ["glass-walls"]
	}
])();
var tr$1 = (() => [
	{
		id: "wood-floors",
		name: "나무 바닥",
		description: "여러 종류의 나무 바닥",
		tileGroupIds: ["oak-floor", "pine-floor"]
	},
	{
		id: "stone-floors",
		name: "돌 바닥",
		description: "대리석과 석재 바닥",
		tileGroupIds: ["marble-floor", "granite-floor"]
	},
	{
		id: "natural-floors",
		name: "자연 바닥",
		description: "모래와 눈 지형 바닥",
		tileGroupIds: ["sand-floor", "snow-floor"]
	}
])();
function nr$1() {
	return new Map(er$1.map((e) => [e.id, {
		...e,
		wallGroupIds: [...e.wallGroupIds]
	}]));
}
function rr$1() {
	return new Map(tr$1.map((e) => [e.id, {
		...e,
		tileGroupIds: [...e.tileGroupIds]
	}]));
}
var sr = (() => [
	{
		type: "solid",
		labelEn: "Solid",
		labelKo: "일반벽"
	},
	{
		type: "window",
		labelEn: "Window",
		labelKo: "창문벽"
	},
	{
		type: "door",
		labelEn: "Door",
		labelKo: "문벽"
	},
	{
		type: "arch",
		labelEn: "Arch",
		labelKo: "아치"
	},
	{
		type: "half",
		labelEn: "Half Wall",
		labelKo: "반벽"
	},
	{
		type: "railing",
		labelEn: "Railing",
		labelKo: "난간"
	},
	{
		type: "glass",
		labelEn: "Glass Wall",
		labelKo: "유리벽"
	}
])();
var cr$1 = (() => ({
	flag: {
		label: "깃발",
		defaultWidth: 1.5,
		defaultHeight: 1,
		windStrength: 1,
		poleType: "side"
	},
	banner: {
		label: "현수막",
		defaultWidth: 1.2,
		defaultHeight: 3,
		windStrength: .3,
		poleType: "top"
	},
	panel: {
		label: "안내판",
		defaultWidth: 2,
		defaultHeight: 1.5,
		windStrength: 0,
		poleType: "frame"
	},
	placard: {
		label: "표지판",
		defaultWidth: 4,
		defaultHeight: 1,
		windStrength: .5,
		poleType: "both"
	}
}))();
var lr = (() => [
	{
		id: "brick-house",
		categoryId: "exterior-walls",
		categoryName: "외벽",
		labelEn: "Brick House",
		labelKo: "벽돌집",
		exteriorColor: "#8b4a34",
		interiorColor: "#eadfce",
		sideColor: "#6f3b2c",
		defaultKind: "solid",
		roughness: .82
	},
	{
		id: "plaster-house",
		categoryId: "interior-walls",
		categoryName: "실내 벽",
		labelEn: "Plaster Room",
		labelKo: "석고 내벽",
		exteriorColor: "#d7d0bf",
		interiorColor: "#f2eadc",
		sideColor: "#b6ac9a",
		defaultKind: "solid",
		roughness: .86
	},
	{
		id: "wood-cabin",
		categoryId: "exterior-walls",
		categoryName: "외벽",
		labelEn: "Wood Cabin",
		labelKo: "나무집",
		exteriorColor: "#8a5a36",
		interiorColor: "#c8a174",
		sideColor: "#6f4529",
		defaultKind: "solid",
		roughness: .74
	},
	{
		id: "stone-cottage",
		categoryId: "exterior-walls",
		categoryName: "외벽",
		labelEn: "Stone Cottage",
		labelKo: "돌집",
		exteriorColor: "#79766d",
		interiorColor: "#d5ceb9",
		sideColor: "#56544e",
		defaultKind: "solid",
		roughness: .9
	},
	{
		id: "modern-concrete",
		categoryId: "exterior-walls",
		categoryName: "외벽",
		labelEn: "Modern Concrete",
		labelKo: "모던 콘크리트",
		exteriorColor: "#858a8c",
		interiorColor: "#e8e8e3",
		sideColor: "#64686a",
		defaultKind: "solid",
		roughness: .8
	},
	{
		id: "shopfront",
		categoryId: "special-walls",
		categoryName: "특수 벽",
		labelEn: "Shopfront",
		labelKo: "상점 전면",
		exteriorColor: "#4b5563",
		interiorColor: "#e5dcc9",
		sideColor: "#374151",
		defaultKind: "window",
		roughness: .48,
		metalness: .08
	},
	{
		id: "glass-office",
		categoryId: "special-walls",
		categoryName: "특수 벽",
		labelEn: "Glass Office",
		labelKo: "유리 오피스",
		exteriorColor: "#8ecae6",
		interiorColor: "#d8f2ff",
		sideColor: "#4b6470",
		defaultKind: "glass",
		roughness: .16,
		metalness: .03
	},
	{
		id: "garden-fence",
		categoryId: "special-walls",
		categoryName: "특수 벽",
		labelEn: "Garden Fence",
		labelKo: "정원 울타리",
		exteriorColor: "#7a5a3a",
		interiorColor: "#9b7653",
		sideColor: "#5d422c",
		defaultKind: "railing",
		roughness: .78
	}
])();
var fr = (() => [
	{
		id: "oak-planks",
		categoryId: "wood-floors",
		categoryName: "나무 바닥",
		labelEn: "Oak Planks",
		labelKo: "오크 판자",
		color: "#8b5a2b",
		roughness: .58
	},
	{
		id: "pine-planks",
		categoryId: "wood-floors",
		categoryName: "나무 바닥",
		labelEn: "Pine Planks",
		labelKo: "소나무 판자",
		color: "#b88952",
		roughness: .62
	},
	{
		id: "walnut-planks",
		categoryId: "wood-floors",
		categoryName: "나무 바닥",
		labelEn: "Walnut Planks",
		labelKo: "월넛 판자",
		color: "#4b2f22",
		roughness: .64
	},
	{
		id: "bamboo-floor",
		categoryId: "wood-floors",
		categoryName: "나무 바닥",
		labelEn: "Bamboo Floor",
		labelKo: "대나무 바닥",
		color: "#c2a15b",
		roughness: .55
	},
	{
		id: "herringbone-wood",
		categoryId: "wood-floors",
		categoryName: "나무 바닥",
		labelEn: "Herringbone",
		labelKo: "헤링본 목재",
		color: "#9a6a3a",
		roughness: .5
	},
	{
		id: "white-marble",
		categoryId: "stone-floors",
		categoryName: "돌 바닥",
		labelEn: "White Marble",
		labelKo: "화이트 대리석",
		color: "#f0f0ec",
		roughness: .22,
		metalness: .05
	},
	{
		id: "black-marble",
		categoryId: "stone-floors",
		categoryName: "돌 바닥",
		labelEn: "Black Marble",
		labelKo: "블랙 대리석",
		color: "#25252a",
		roughness: .2,
		metalness: .08
	},
	{
		id: "granite",
		categoryId: "stone-floors",
		categoryName: "돌 바닥",
		labelEn: "Granite",
		labelKo: "화강암",
		color: "#77746f",
		roughness: .42,
		metalness: .03
	},
	{
		id: "slate",
		categoryId: "stone-floors",
		categoryName: "돌 바닥",
		labelEn: "Slate",
		labelKo: "슬레이트",
		color: "#3f4a4d",
		roughness: .62
	},
	{
		id: "basalt",
		categoryId: "stone-floors",
		categoryName: "돌 바닥",
		labelEn: "Basalt",
		labelKo: "현무암",
		color: "#2c2f31",
		roughness: .72
	},
	{
		id: "limestone",
		categoryId: "stone-floors",
		categoryName: "돌 바닥",
		labelEn: "Limestone",
		labelKo: "석회암",
		color: "#c8bea8",
		roughness: .66
	},
	{
		id: "cobblestone",
		categoryId: "masonry-floors",
		categoryName: "석재·벽돌 포장",
		labelEn: "Cobblestone",
		labelKo: "자갈석",
		color: "#6f6b60",
		roughness: .82
	},
	{
		id: "brick-pavers",
		categoryId: "masonry-floors",
		categoryName: "석재·벽돌 포장",
		labelEn: "Brick Pavers",
		labelKo: "벽돌 포장",
		color: "#9a4f37",
		roughness: .78
	},
	{
		id: "terracotta",
		categoryId: "masonry-floors",
		categoryName: "석재·벽돌 포장",
		labelEn: "Terracotta",
		labelKo: "테라코타",
		color: "#b85f3c",
		roughness: .76
	},
	{
		id: "concrete",
		categoryId: "urban-floors",
		categoryName: "도로 바닥",
		labelEn: "Concrete",
		labelKo: "콘크리트",
		color: "#8b8d8c",
		roughness: .86
	},
	{
		id: "asphalt",
		categoryId: "urban-floors",
		categoryName: "도로 바닥",
		labelEn: "Asphalt",
		labelKo: "아스팔트",
		color: "#242629",
		roughness: .9
	},
	{
		id: "ceramic-white",
		categoryId: "decor-floors",
		categoryName: "장식 바닥",
		labelEn: "White Ceramic",
		labelKo: "화이트 세라믹",
		color: "#f7f7f2",
		roughness: .28
	},
	{
		id: "checker-tile",
		categoryId: "decor-floors",
		categoryName: "장식 바닥",
		labelEn: "Checker Tile",
		labelKo: "체커 타일",
		color: "#d9d9d2",
		roughness: .32
	},
	{
		id: "mosaic-blue",
		categoryId: "decor-floors",
		categoryName: "장식 바닥",
		labelEn: "Blue Mosaic",
		labelKo: "블루 모자이크",
		color: "#3b78a0",
		roughness: .34
	},
	{
		id: "metal-grate",
		categoryId: "special-floors",
		categoryName: "특수 바닥",
		labelEn: "Metal Grate",
		labelKo: "금속 그레이팅",
		color: "#5c6268",
		material: "METAL",
		roughness: .38,
		metalness: .75
	},
	{
		id: "glass-tile",
		categoryId: "special-floors",
		categoryName: "특수 바닥",
		labelEn: "Glass Tile",
		labelKo: "유리 타일",
		color: "#9ed8ff",
		material: "GLASS",
		roughness: .08,
		opacity: .42,
		transparent: !0
	},
	{
		id: "sandstone",
		categoryId: "natural-floors",
		categoryName: "자연 바닥",
		labelEn: "Sandstone",
		labelKo: "사암",
		color: "#c9ab75",
		roughness: .88
	},
	{
		id: "snow-ice",
		categoryId: "natural-floors",
		categoryName: "자연 바닥",
		labelEn: "Snow Ice",
		labelKo: "눈 얼음",
		color: "#eef5ff",
		roughness: .5,
		metalness: .02
	},
	{
		id: "moss-stone",
		categoryId: "natural-floors",
		categoryName: "자연 바닥",
		labelEn: "Moss Stone",
		labelKo: "이끼 낀 돌",
		color: "#60704a",
		roughness: .84
	}
])();
var pr = (() => [
	{
		type: "sakura",
		labelEn: "Sakura",
		labelKo: "벚꽃나무"
	},
	{
		type: "oak",
		labelEn: "Oak",
		labelKo: "참나무"
	},
	{
		type: "pine",
		labelEn: "Pine",
		labelKo: "소나무"
	},
	{
		type: "maple",
		labelEn: "Maple",
		labelKo: "단풍나무"
	},
	{
		type: "birch",
		labelEn: "Birch",
		labelKo: "자작나무"
	},
	{
		type: "willow",
		labelEn: "Willow",
		labelKo: "버드나무"
	},
	{
		type: "cypress",
		labelEn: "Cypress",
		labelKo: "사이프러스"
	},
	{
		type: "dead",
		labelEn: "Dead Tree",
		labelKo: "고목"
	}
])();
var mr = (() => ({
	sakura: {
		primaryColor: "#f7bfd2",
		secondaryColor: "#5e3d30"
	},
	oak: {
		primaryColor: "#4f8f3a",
		secondaryColor: "#6b4a2a"
	},
	pine: {
		primaryColor: "#2f6f45",
		secondaryColor: "#5b3b24"
	},
	maple: {
		primaryColor: "#d05a2d",
		secondaryColor: "#654126"
	},
	birch: {
		primaryColor: "#87b95a",
		secondaryColor: "#e8e1cf"
	},
	willow: {
		primaryColor: "#7fae55",
		secondaryColor: "#6a5635"
	},
	cypress: {
		primaryColor: "#315f3a",
		secondaryColor: "#59402d"
	},
	dead: {
		primaryColor: "#8b7a61",
		secondaryColor: "#4b392c"
	}
}))();
var hr = (() => [
	{
		type: "none",
		labelEn: "None",
		labelKo: "없음"
	},
	{
		type: "water",
		labelEn: "Water",
		labelKo: "물"
	},
	{
		type: "grass",
		labelEn: "Grass",
		labelKo: "잔디"
	},
	{
		type: "sand",
		labelEn: "Sand",
		labelKo: "모래"
	},
	{
		type: "snowfield",
		labelEn: "Snowfield",
		labelKo: "눈밭"
	},
	{
		type: "dirt",
		labelEn: "Dirt path",
		labelKo: "흙길"
	},
	{
		type: "farm",
		labelEn: "Farm field",
		labelKo: "밭"
	}
])();
var gr = (() => [
	{
		type: "box",
		labelEn: "Box",
		labelKo: "박스"
	},
	{
		type: "stairs",
		labelEn: "Stairs",
		labelKo: "계단"
	},
	{
		type: "round",
		labelEn: "Round",
		labelKo: "원형"
	},
	{
		type: "ramp",
		labelEn: "Ramp",
		labelKo: "경사"
	}
])();
function br(e) {
	if (e.initialized) return;
	e.meshes.set("brick-wall", {
		id: "brick-wall",
		color: "#8B4513",
		material: "STANDARD",
		roughness: .8
	}), e.meshes.set("glass-wall", {
		id: "glass-wall",
		material: "GLASS",
		opacity: .3,
		transparent: !0
	}), e.meshes.set("concrete-wall", {
		id: "concrete-wall",
		color: "#808080",
		material: "STANDARD",
		roughness: .9
	}), e.meshes.set("wood-floor", {
		id: "wood-floor",
		color: "#654321",
		material: "STANDARD",
		roughness: .6
	}), e.meshes.set("marble-floor", {
		id: "marble-floor",
		color: "#f0f0f0",
		material: "STANDARD",
		roughness: .2,
		metalness: .1
	}), e.meshes.set("sand-floor", {
		id: "sand-floor",
		color: "#c9ab75",
		material: "STANDARD",
		roughness: .96,
		metalness: .02
	}), e.meshes.set("snow-floor", {
		id: "snow-floor",
		color: "#eef5ff",
		material: "STANDARD",
		roughness: .9,
		metalness: 0
	});
	for (let [t, n] of nr$1()) e.wallCategories.set(t, n);
	for (let [t, n] of rr$1()) e.tileCategories.set(t, n);
	e.wallGroups.set("brick-walls", {
		id: "brick-walls",
		name: "벽돌 벽",
		frontMeshId: "brick-wall",
		backMeshId: "brick-wall",
		sideMeshId: "brick-wall",
		walls: []
	}), e.wallGroups.set("glass-walls", {
		id: "glass-walls",
		name: "유리 벽",
		frontMeshId: "glass-wall",
		backMeshId: "glass-wall",
		sideMeshId: "glass-wall",
		walls: []
	}), e.wallGroups.set("concrete-walls", {
		id: "concrete-walls",
		name: "콘크리트 벽",
		frontMeshId: "concrete-wall",
		backMeshId: "concrete-wall",
		sideMeshId: "concrete-wall",
		walls: []
	}), e.wallGroups.set("plaster-walls", {
		id: "plaster-walls",
		name: "회벽",
		frontMeshId: "brick-wall",
		backMeshId: "brick-wall",
		sideMeshId: "brick-wall",
		walls: []
	}), e.wallGroups.set("painted-walls", {
		id: "painted-walls",
		name: "페인트 벽",
		frontMeshId: "brick-wall",
		backMeshId: "brick-wall",
		sideMeshId: "brick-wall",
		walls: []
	});
	for (let t of lr) $n$1(e, t);
	e.tileGroups.set("oak-floor", {
		id: "oak-floor",
		name: "참나무 바닥",
		floorMeshId: "wood-floor",
		tiles: []
	}), e.tileGroups.set("pine-floor", {
		id: "pine-floor",
		name: "소나무 바닥",
		floorMeshId: "wood-floor",
		tiles: []
	}), e.tileGroups.set("marble-floor", {
		id: "marble-floor",
		name: "대리석 바닥",
		floorMeshId: "marble-floor",
		tiles: []
	}), e.tileGroups.set("granite-floor", {
		id: "granite-floor",
		name: "화강암 바닥",
		floorMeshId: "marble-floor",
		tiles: []
	}), e.tileGroups.set("sand-floor", {
		id: "sand-floor",
		name: "모래 바닥",
		floorMeshId: "sand-floor",
		tiles: []
	}), e.tileGroups.set("snow-floor", {
		id: "snow-floor",
		name: "눈 바닥",
		floorMeshId: "snow-floor",
		tiles: []
	});
	for (let t of fr) Qn$1(e, t, !0);
	e.selectedWallCategoryId = "exterior-walls", e.selectedWallGroupId = "brick-walls", e.selectedTileCategoryId = "wood-floors", e.selectedTileGroupId = "oak-floor";
	let t = e.tileGroups.get("oak-floor"), n = e.tileGroups.get("marble-floor"), r = e.tileGroups.get("sand-floor"), i = e.tileGroups.get("snow-floor"), a = z$2.GRID_CELL_SIZE, o = (t, n) => {
		let r = En$1(n);
		t.tiles.push(r), e.spatialIndex.indexTile(r);
	};
	if (t && n) {
		for (let e = -3; e <= 3; e++) for (let s = -3; s <= 3; s++) {
			let c = e * a, l = s * a, u = Math.abs(e) <= 1 && Math.abs(s) <= 1, d = e >= 2 && s === -2, f = e >= 2 && s === -3, p = e <= -2 && s >= 2, m = e === 3 && s === 2, h = e === -3 && s === 2, g = e === -2 && s === 2, _ = e === 2 && s === -3, v = (p ? r : void 0) ?? (f ? i : void 0) ?? (u ? n : void 0) ?? t, y = f ? 2 : d || p || m ? 1 : u ? e === 0 && s === 0 ? 2 : 1 : 0, b = {
				id: `demo-${e + 3}-${s + 3}`,
				position: {
					x: c,
					y: y * z$2.HEIGHT_STEP,
					z: l
				},
				tileGroupId: v.id,
				size: 1,
				shape: h ? "round" : g ? "ramp" : _ ? "stairs" : "box"
			};
			d ? o(v, {
				...b,
				objectType: "grass",
				objectConfig: { grassDensity: 90 }
			}) : f ? o(v, {
				...b,
				objectType: "snowfield"
			}) : p ? o(v, {
				...b,
				objectType: "sand"
			}) : o(v, b);
		}
		e.objects.push({
			id: "demo-sakura-1",
			type: "sakura",
			position: {
				x: 3 * a,
				y: 0,
				z: 0
			},
			config: { size: a }
		}, {
			id: "demo-flag-1",
			type: "flag",
			position: {
				x: 0,
				y: 0,
				z: -3 * a
			},
			config: {
				flagWidth: 1.5,
				flagHeight: 1,
				flagStyle: "flag"
			}
		}, {
			id: "demo-fire-1",
			type: "fire",
			position: {
				x: 3 * a,
				y: z$2.HEIGHT_STEP,
				z: 2 * a
			},
			config: { fireIntensity: 1.5 }
		});
	}
	e.initialized = !0;
}
var xr = (() => class {
	constructor() {
		this.tileIndex = new Map(), this.tileCells = new Map(), this.tileMeta = new Map(), this.wallIndex = new Map(), this.wallCells = new Map(), this.wallMeta = new Map(), this.placementColumns = new Map(), this.placementCells = new Map();
	}
	replaceTiles(e, t) {
		let n = t.map((e) => {
			let { x: t, y: n, z: r } = e.position, i = Ut$1(e) / 2;
			return {
				id: e.id,
				meta: {
					x: t,
					z: r,
					y: n,
					halfSize: i
				},
				keys: Ln$1(t - i, t + i, r - i, r + i, z$2.GRID_CELL_SIZE),
				cells: Tn$1(e).map(({ x: e, z: t, level: n }) => ({
					x: e,
					z: t,
					level: n
				}))
			};
		});
		for (let { id: t } of e) this.unindexTile(t);
		for (let { id: e, meta: t, keys: r, cells: i } of n) this.unindexTile(e), this.tileMeta.set(e, t), Rn$1(this.tileIndex, this.tileCells, e, r), this.occupy(e, i);
	}
	indexTile(e) {
		this.replaceTiles([], [e]);
	}
	unindexTile(e) {
		Fn$1(this.tileIndex, this.tileCells, e), this.tileMeta.delete(e), this.vacate(e);
	}
	replaceWalls(e, t) {
		let n = t.map((e) => {
			let [t, , n] = U$4(e).center;
			return {
				id: e.id,
				meta: {
					x: e.position.x,
					z: e.position.z,
					rotY: e.rotation.y
				},
				keys: Ln$1(t - J$2, t + J$2, n - J$2, n + J$2, 1)
			};
		});
		for (let { id: t } of e) this.unindexWall(t);
		for (let { id: e, meta: t, keys: r } of n) this.unindexWall(e), this.wallMeta.set(e, t), Rn$1(this.wallIndex, this.wallCells, e, r);
	}
	indexWall(e) {
		this.replaceWalls([], [e]);
	}
	unindexWall(e) {
		Fn$1(this.wallIndex, this.wallCells, e), this.wallMeta.delete(e);
	}
	occupy(e, t) {
		this.vacate(e);
		for (let n of t) {
			let t = K$5(n.x, n.z), r = this.placementColumns.get(t);
			r ? r.add(e) : this.placementColumns.set(t, new Set([e]));
		}
		this.placementCells.set(e, t);
	}
	vacate(e) {
		let t = this.placementCells.get(e);
		if (t) {
			for (let n of t) {
				let t = K$5(n.x, n.z), r = this.placementColumns.get(t);
				r?.delete(e) && r.size === 0 && this.placementColumns.delete(t);
			}
			this.placementCells.delete(e);
		}
	}
	isOccupied(e, t) {
		for (let n of e) {
			let e = this.placementColumns.get(K$5(n.x, n.z));
			if (e) {
				for (let r of e) if (r !== t) {
					for (let e of this.placementCells.get(r)) if (e.x === n.x && e.z === n.z && e.level === n.level) return !0;
				}
			}
		}
		return !1;
	}
})();
function Y$4(e) {
	return typeof e != "object" || !e ? e : typeof structuredClone == "function" ? structuredClone(e) : JSON.parse(JSON.stringify(e));
}
var Sr = (() => [
	"meshes",
	"wallGroups",
	"tileGroups",
	"blocks",
	"objects",
	"showSnow",
	"showFog",
	"fogColor",
	"weatherEffect",
	"climate",
	"worldSurface",
	"wallCategories",
	"tileCategories"
])();
function Cr(e) {
	return Sr.map((t) => e[t]);
}
function wr(e) {
	return {
		version: 1,
		meshes: Array.from(e.meshes.values(), Y$4),
		wallGroups: Array.from(e.wallGroups.values(), Y$4),
		tileGroups: Array.from(e.tileGroups.values(), Y$4),
		blocks: e.blocks.map(Y$4),
		objects: e.objects.map(Y$4),
		showSnow: e.showSnow,
		showFog: e.showFog,
		fogColor: e.fogColor,
		weatherEffect: e.weatherEffect,
		climate: e.climate,
		worldSurface: e.worldSurface,
		wallCategories: Array.from(e.wallCategories.values(), Y$4),
		tileCategories: Array.from(e.tileCategories.values(), Y$4)
	};
}
function Tr(e) {
	if (!e || typeof e != "object" || !("x" in e) || !Number.isFinite(e.x) || !("y" in e) || !Number.isFinite(e.y) || !("z" in e) || !Number.isFinite(e.z)) throw RangeError("Invalid building transform");
}
function Er(e, t) {
	return Array.isArray(e) && e.every((e) => {
		if (!e || typeof e != "object") return !1;
		let n = e, r = n[t];
		return typeof n.id == "string" && typeof n.name == "string" && (n.description === void 0 || typeof n.description == "string") && Array.isArray(r) && r.every((e) => typeof e == "string");
	});
}
function Dr(e) {
	if (e !== void 0 && (typeof e != "number" || !Number.isFinite(e) || e <= 0)) throw RangeError("Invalid building size");
}
function Or(e, t) {
	if (t == null) return;
	if (typeof t != "object" || Array.isArray(t)) throw Error("Invalid building snapshot");
	if (t.version !== void 0 && t.version !== 1) throw Error("Unsupported building snapshot version");
	let n = [
		"meshes",
		"wallGroups",
		"tileGroups",
		"blocks",
		"objects",
		"wallCategories",
		"tileCategories"
	], r = [
		"showSnow",
		"showFog",
		"fogColor",
		"weatherEffect",
		"climate",
		"worldSurface"
	];
	if (![...n, ...r].some((e) => Object.prototype.hasOwnProperty.call(t, e))) throw Error("Empty building snapshot");
	for (let e of n) if (Object.prototype.hasOwnProperty.call(t, e) && !Array.isArray(t[e])) throw Error(`Invalid building snapshot collection: ${e}`);
	if (t.showSnow !== void 0 && typeof t.showSnow != "boolean" || t.showFog !== void 0 && typeof t.showFog != "boolean" || t.fogColor !== void 0 && typeof t.fogColor != "string" || t.weatherEffect !== void 0 && ![
		"none",
		"snow",
		"rain",
		"storm",
		"wind"
	].includes(t.weatherEffect) || t.climate !== void 0 && !vt.includes(t.climate) || t.worldSurface !== void 0 && !["ground", "water"].includes(t.worldSurface)) throw Error("Invalid building snapshot settings");
	if (t.wallCategories !== void 0 && !Er(t.wallCategories, "wallGroupIds") || t.tileCategories !== void 0 && !Er(t.tileCategories, "tileGroupIds")) throw Error("Invalid building snapshot categories");
	for (let e of t.tileGroups ?? []) for (let t of e.tiles) Tr(t.position), Dr(t.size);
	for (let e of t.wallGroups ?? []) for (let t of e.walls) Tr(t.position), Tr(t.rotation);
	for (let e of t.blocks ?? []) if (Tr(e.position), e.size !== void 0) {
		if (e.size === null || typeof e.size != "object") throw RangeError("Invalid building size");
		Dr(e.size.x), Dr(e.size.y), Dr(e.size.z);
	}
	for (let e of t.objects ?? []) Tr(e.position);
	t = Y$4(t), e.meshes.clear(), e.wallGroups.clear(), e.tileGroups.clear(), e.spatialIndex = new xr();
	for (let n of t.meshes ?? []) e.meshes.set(n.id, { ...n });
	jr$1(e, t.tileGroups ?? []), Mr$1(e, t.wallGroups ?? []), e.blocks = (t.blocks ?? []).map((t) => {
		let n = t.cell ?? q(t.position);
		return e.spatialIndex.occupy(t.id, Cn$1(n, t.size)), {
			...t,
			cell: n
		};
	}), e.objects = (t.objects ?? []).map((e) => ({ ...e })), e.showSnow = t.showSnow ?? !1, e.showFog = t.showFog ?? !1, e.fogColor = t.fogColor ?? "#cfd8e3", e.weatherEffect = t.weatherEffect ?? (e.showSnow ? "snow" : "none"), e.climate = t.climate ?? "off", e.worldSurface = t.worldSurface ?? "ground", t.wallCategories ? e.wallCategories = new Map(t.wallCategories.map((e) => [e.id, e])) : e.wallCategories.size === 0 && (e.wallCategories = nr$1()), t.tileCategories ? e.tileCategories = new Map(t.tileCategories.map((e) => [e.id, e])) : e.tileCategories.size === 0 && (e.tileCategories = rr$1()), Ar$1(e, "selectedTileGroupId", e.tileGroups), Ar$1(e, "selectedWallGroupId", e.wallGroups), e.initialized = !0;
}
function kr(e, t) {
	Object.assign(e, {
		meshes: t.meshes,
		wallGroups: t.wallGroups,
		tileGroups: t.tileGroups,
		blocks: t.blocks,
		objects: t.objects,
		spatialIndex: t.spatialIndex,
		initialized: t.initialized,
		showSnow: t.showSnow,
		showFog: t.showFog,
		fogColor: t.fogColor,
		weatherEffect: t.weatherEffect,
		climate: t.climate,
		worldSurface: t.worldSurface,
		wallCategories: t.wallCategories,
		tileCategories: t.tileCategories
	}), Ar$1(e, "selectedTileGroupId", e.tileGroups), Ar$1(e, "selectedWallGroupId", e.wallGroups);
}
function Ar$1(e, t, n) {
	let r = e[t];
	if (r && n.has(r)) return;
	let i = n.keys().next();
	if (i.done) {
		delete e[t];
		return;
	}
	e[t] = i.value;
}
function jr$1(e, t) {
	for (let n of t) {
		let t = n.tiles.map((t) => {
			let n = En$1(t);
			return e.spatialIndex.indexTile(n), n;
		});
		e.tileGroups.set(n.id, {
			...n,
			tiles: t
		});
	}
}
function Mr$1(e, t) {
	for (let n of t) {
		let t = n.walls.map((t) => {
			let n = {
				...t,
				edge: W$4(t)
			};
			return e.spatialIndex.indexWall(n), n;
		});
		e.wallGroups.set(n.id, {
			...n,
			walls: t
		});
	}
}
var Nr$1 = (() => 90)();
function Pr$1(e, t, n, r = {}) {
	if (e === "farm") return { farm: { ...r } };
	if (e === "grass") return {
		grassDensity: Nr$1,
		terrainColor: t,
		terrainAccentColor: n
	};
	if (e === "sand" || e === "snowfield" || e === "dirt") return {
		terrainColor: t,
		terrainAccentColor: n
	};
}
function Fr(e, t) {
	return {
		addMesh: (t) => e((e) => {
			e.meshes.set(t.id, t);
		}),
		updateMesh: (t, n) => e((e) => {
			let r = e.meshes.get(t);
			r && e.meshes.set(t, {
				...r,
				...n
			});
		}),
		removeMesh: (t) => e((e) => {
			e.meshes.delete(t);
		}),
		addWallGroup: (t) => e((e) => {
			let n = t.walls.map((e) => ({
				...e,
				edge: W$4(e)
			}));
			e.spatialIndex.replaceWalls(e.wallGroups.get(t.id)?.walls ?? [], n), e.wallGroups.set(t.id, {
				...t,
				walls: n
			});
		}),
		updateWallGroup: (t, n) => e((e) => {
			let r = e.wallGroups.get(t);
			if (r) {
				let i = n.walls?.map((e) => ({
					...e,
					edge: W$4(e)
				}));
				i && e.spatialIndex.replaceWalls(r.walls, i), e.wallGroups.set(t, {
					...r,
					...n,
					...i ? { walls: i } : {}
				});
			}
		}),
		removeWallGroup: (t) => e((e) => {
			let n = e.wallGroups.get(t);
			n && e.spatialIndex.replaceWalls(n.walls, []), e.wallGroups.delete(t);
		}),
		addWall: (t, n) => e((e) => {
			let r = e.wallGroups.get(t);
			if (r) {
				let t = n.materialId ?? e.currentWallMaterialId, i = n.wallKind ?? e.currentWallKind ?? r.defaultWallKind ?? "solid", a = {
					...n,
					...t ? { materialId: t } : {},
					wallKind: i,
					edge: W$4(n)
				};
				r.walls.push(a), e.spatialIndex.indexWall(a);
			}
		}),
		updateWall: (t, n, r) => e((e) => {
			let i = e.wallGroups.get(t);
			if (i) {
				let t = i.walls.findIndex((e) => e.id === n);
				if (t !== -1) {
					let n = i.walls[t];
					n && (Object.assign(n, r), (r.position !== void 0 || r.rotation !== void 0) && (n.edge = W$4(n), e.spatialIndex.indexWall(n)));
				}
			}
		}),
		moveWallToGroup: (t, n) => e((e) => {
			let r = e.wallGroups.get(n);
			if (!r) return;
			let i, a = -1;
			for (let n of e.wallGroups.values()) if (a = n.walls.findIndex((e) => e.id === t), a !== -1) {
				i = n;
				break;
			}
			if (!i || a === -1 || i.id === n) {
				e.selectedWallGroupId = n;
				return;
			}
			let o = i.walls[a];
			if (!o) return;
			let { materialId: s, ...c } = o;
			i.walls.splice(a, 1), r.walls.push({
				...c,
				wallGroupId: n
			}), e.selectedWallGroupId = n;
		}),
		removeWall: (t, n) => e((e) => {
			let r = e.wallGroups.get(t);
			r?.walls.some((e) => e.id === n) && (e.spatialIndex.unindexWall(n), r.walls = r.walls.filter((e) => e.id !== n), e.selectedWallId === n && (e.selectedWallId = null));
		}),
		addTileGroup: (t) => e((e) => {
			let n = t.tiles.map(En$1);
			e.spatialIndex.replaceTiles(e.tileGroups.get(t.id)?.tiles ?? [], n), e.tileGroups.set(t.id, {
				...t,
				tiles: n
			});
		}),
		updateTileGroup: (t, n) => e((e) => {
			let r = e.tileGroups.get(t);
			if (r) {
				let i = n.tiles?.map(En$1);
				i && e.spatialIndex.replaceTiles(r.tiles, i), e.tileGroups.set(t, {
					...r,
					...n,
					...i ? { tiles: i } : {}
				});
			}
		}),
		removeTileGroup: (t) => e((e) => {
			let n = e.tileGroups.get(t);
			n && e.spatialIndex.replaceTiles(n.tiles, []), e.tileGroups.delete(t);
		}),
		addTile: (t, n) => e((e) => {
			let r = e.tileGroups.get(t);
			if (r) {
				let t = n.objectType ?? e.selectedTileObjectType, i = n.objectConfig ?? Pr$1(t, e.currentTerrainColor, e.currentTerrainAccentColor, e.currentFarm), a = n.materialId ?? e.currentTileMaterialId, o = En$1({
					...n,
					...a ? { materialId: a } : {},
					objectType: t,
					...i ? { objectConfig: i } : {}
				});
				r.tiles.push(o), e.spatialIndex.indexTile(o);
			}
		}),
		updateTile: (t, n, r) => e((e) => {
			let i = e.tileGroups.get(t);
			if (i) {
				let t = i.tiles.findIndex((e) => e.id === n);
				if (t !== -1) {
					let n = i.tiles[t];
					if (n && (Object.assign(n, r), r.position !== void 0 || r.size !== void 0 || r.cell !== void 0 || r.footprint !== void 0)) {
						let { cell: t, footprint: i, ...a } = n, o = En$1({
							...a,
							...r.cell ? { cell: r.cell } : {},
							...r.footprint ? { footprint: r.footprint } : {}
						});
						Object.assign(n, {
							position: o.position,
							cell: o.cell,
							footprint: o.footprint
						}), e.spatialIndex.indexTile(o);
					}
				}
			}
		}),
		removeTile: (t, n) => e((e) => {
			let r = e.tileGroups.get(t);
			if (r) {
				let t = r.tiles.filter((e) => e.id !== n);
				t.length !== r.tiles.length && e.spatialIndex.unindexTile(n), r.tiles = t, e.selectedTileId === n && (e.selectedTileId = null);
			}
		}),
		addBlock: (t) => e((e) => {
			let n = t.cell ?? q(t.position);
			e.spatialIndex.occupy(t.id, Cn$1(n, t.size)), e.blocks.push({
				...t,
				cell: n
			});
		}),
		updateBlock: (t, n) => e((e) => {
			let r = e.blocks.findIndex((e) => e.id === t);
			if (r === -1) return;
			let i = e.blocks[r];
			i && (Object.assign(i, n), (n.position !== void 0 || n.cell !== void 0) && (i.cell = n.cell ?? q(i.position)), e.spatialIndex.occupy(t, kn$1(i)));
		}),
		removeBlock: (t) => e((e) => {
			let n = e.blocks.filter((e) => e.id !== t);
			n.length !== e.blocks.length && e.spatialIndex.vacate(t), e.blocks = n, e.selectedBlockId === t && (e.selectedBlockId = null);
		}),
		snapPosition: (e) => {
			let { snapToGrid: n } = t();
			return n ? dn$1(e) : e;
		},
		checkTilePosition: (e) => {
			let { currentTileMultiplier: n, spatialIndex: r } = t(), i = xn(q(Wt$1(e, n)), n);
			return r.isOccupied(i, "__candidate_tile__");
		},
		checkBlockPosition: (e) => t().spatialIndex.isOccupied(kn$1(e), "__candidate_block__"),
		getSupportHeightAt: (e) => {
			let { spatialIndex: n, blocks: r, currentTileMultiplier: i, editMode: a } = t();
			return Kn$1(n.tileIndex, n.tileMeta, r, e, i, a === "block");
		},
		checkWallPosition: (e, n) => {
			let { spatialIndex: r } = t();
			return qn(r.wallIndex, r.wallMeta, e, n);
		},
		serialize: () => wr(t()),
		prepareHydrate: (n) => {
			if (n == null) return () => {};
			let r = produce(t(), (e) => Or(e, n));
			return () => e((e) => kr(e, r));
		},
		hydrate: (e) => t().prepareHydrate(e)(),
		addWallCategory: (t) => e((e) => {
			e.wallCategories.set(t.id, t);
		}),
		updateWallCategory: (t, n) => e((e) => {
			let r = e.wallCategories.get(t);
			r && e.wallCategories.set(t, {
				...r,
				...n
			});
		}),
		removeWallCategory: (t) => e((e) => {
			e.wallCategories.delete(t);
		}),
		addTileCategory: (t) => e((e) => {
			e.tileCategories.set(t.id, t);
		}),
		updateTileCategory: (t, n) => e((e) => {
			let r = e.tileCategories.get(t);
			r && e.tileCategories.set(t, {
				...r,
				...n
			});
		}),
		removeTileCategory: (t) => e((e) => {
			e.tileCategories.delete(t);
		}),
		addObject: (t) => e((e) => {
			e.objects.push(t);
		}),
		removeObject: (t) => e((e) => {
			e.objects = e.objects.filter((e) => e.id !== t);
		}),
		updateObject: (t, n) => e((e) => {
			let r = e.objects.findIndex((e) => e.id === t);
			if (r !== -1) {
				let t = e.objects[r];
				t && Object.assign(t, n);
			}
		})
	};
}
var Ir = (() => "custom-tiles")();
function Lr(e, t) {
	return {
		setEditMode: (t) => e((e) => {
			t === "none" ? e.editMode !== "none" && (e.showGrid = !1) : e.showGrid = !0, e.editMode = t;
		}),
		setBuildingTool: (t) => e((e) => {
			e.buildingTool = t, e.selectedTileId = null, e.selectedWallId = null, e.selectedBlockId = null;
		}),
		applyToolTo: (e) => {
			let n = t(), { buildingTool: r, editMode: i } = n;
			if (r === "place") return;
			let a = r === "erase";
			if (i === "object" || i === "block") {
				if (!a) return;
				i === "object" ? n.removeObject(e) : n.removeBlock(e);
				return;
			}
			if (i === "tile") {
				let t = [...n.tileGroups.values()].find((t) => t.tiles.some((t) => t.id === e));
				if (!t) return;
				if (a) return n.removeTile(t.id, e);
				let r = n.selectedTileGroupId ? n.tileGroups.get(n.selectedTileGroupId) : void 0, i = n.currentTileMaterialId ?? r?.floorMeshId, o = n.selectedTileObjectType, s = Pr$1(o, n.currentTerrainColor, n.currentTerrainAccentColor, n.currentFarm);
				n.updateTile(t.id, e, {
					...i ? { materialId: i } : {},
					objectType: o,
					...s ? { objectConfig: s } : {}
				});
				return;
			}
			if (i === "wall") {
				let t = [...n.wallGroups.values()].find((t) => t.walls.some((t) => t.id === e));
				if (!t) return;
				if (a) return n.removeWall(t.id, e);
				let r = n.selectedWallGroupId;
				r && r !== t.id && n.wallGroups.has(r) && n.moveWallToGroup(e, r), n.updateWall(r && n.wallGroups.has(r) ? r : t.id, e, { wallKind: n.currentWallKind });
			}
		},
		setShowGrid: (t) => e((e) => {
			e.showGrid = t;
		}),
		setGridSize: (t) => e((e) => {
			e.gridSize = t;
		}),
		setSnapToGrid: (t) => e((e) => {
			e.snapToGrid = t;
		}),
		setHoverPosition: (n) => {
			let r = t().hoverPosition;
			r !== n && (r && n && r.x === n.x && r.y === n.y && r.z === n.z || e((e) => {
				e.hoverPosition = n;
			}));
		},
		setTileMultiplier: (t) => e((e) => {
			e.currentTileMultiplier = t;
		}),
		setTileHeight: (t) => e((e) => {
			let n = Math.max(0, Math.min(6, Math.round(t)));
			e.currentTileHeight = e.currentTileShape === "stairs" || e.currentTileShape === "ramp" ? Math.max(1, n) : n;
		}),
		setTileShape: (t) => e((e) => {
			e.currentTileShape = t, (t === "stairs" || t === "ramp") && e.currentTileHeight === 0 && (e.currentTileHeight = 1);
		}),
		setTileRotation: (t) => e((e) => {
			e.currentTileRotation = t;
		}),
		setCurrentTileMaterialId: (t) => e((e) => {
			e.currentTileMaterialId = t;
		}),
		setCustomTileDraft: (t) => e((e) => {
			t.name !== void 0 && (e.currentCustomTileName = t.name), t.color !== void 0 && (e.currentCustomTileColor = t.color), t.textureUrl !== void 0 && (e.currentCustomTileTextureUrl = t.textureUrl);
		}),
		applyTilePreset: (t) => e((e) => {
			let n = fr.find((e) => e.id === t);
			n && (e.selectedTileCategoryId = n.categoryId, e.selectedTileGroupId = Qn$1(e, n), e.currentTileMaterialId = null);
		}),
		applyCustomTile: () => e((e) => {
			let t = e.currentCustomTileName.trim() || "사용자 지정 바닥", n = e.currentCustomTileColor || "#8f8f8f", r = e.currentCustomTileTextureUrl.trim(), i = encodeURIComponent(JSON.stringify([
				t,
				n,
				r
			])), a = `custom-tile-${i}`, o = `custom-tile-group-${i}`;
			Jn$1(e, Ir, "사용자 지정 바닥", "직접 만든 바닥 맵"), Yn$1(e, Ir, o), e.meshes.set(a, {
				id: a,
				color: n,
				material: "STANDARD",
				roughness: .62,
				metalness: .02,
				...r ? {
					mapTextureUrl: r,
					textureUrl: r
				} : {}
			}), e.tileGroups.has(o) || e.tileGroups.set(o, {
				id: o,
				name: t,
				floorMeshId: a,
				tiles: []
			}), e.selectedTileCategoryId = Ir, e.selectedTileGroupId = o, e.currentTileMaterialId = null;
		}),
		setWallRotation: (t) => e((e) => {
			e.currentWallRotation = t;
		}),
		setCurrentWallMaterialId: (t) => e((e) => {
			e.currentWallMaterialId = t;
		}),
		setWallKind: (t) => e((e) => {
			if (e.currentWallKind = t, e.selectedWallId) for (let n of e.wallGroups.values()) {
				let r = n.walls.find((t) => t.id === e.selectedWallId);
				if (r) {
					r.wallKind = t;
					return;
				}
			}
		}),
		applyWallPreset: (t) => e((e) => {
			let n = lr.find((e) => e.id === t);
			n && (e.selectedWallCategoryId = n.categoryId, e.selectedWallGroupId = $n$1(e, n), e.currentWallKind = n.defaultKind, e.currentWallMaterialId = null);
		}),
		isInEditMode: () => {
			let { editMode: e } = t();
			return e !== "none";
		},
		setSelectedWallCategory: (t) => e((e) => {
			e.selectedWallCategoryId = t;
			let n = e.wallCategories.get(t);
			if (n && n.wallGroupIds.length > 0) {
				let t = n.wallGroupIds[0];
				t && (e.selectedWallGroupId = t);
			}
		}),
		setSelectedTileCategory: (t) => e((e) => {
			e.selectedTileCategoryId = t;
			let n = e.tileCategories.get(t);
			if (n && n.tileGroupIds.length > 0) {
				let t = n.tileGroupIds[0];
				t && (e.selectedTileGroupId = t);
			}
		}),
		setSelectedTileObjectType: (t) => e((e) => {
			e.selectedTileObjectType = t, t === "grass" ? (e.currentTerrainColor = "#5a7a35", e.currentTerrainAccentColor = "#8fbc5a") : t === "water" ? (e.currentTerrainColor = "#2f8dbd", e.currentTerrainAccentColor = "#9ed6c8") : t === "sand" ? (e.currentTerrainColor = "#b89b66", e.currentTerrainAccentColor = "#e0c27a") : t === "snowfield" && (e.currentTerrainColor = "#dcecff", e.currentTerrainAccentColor = "#ffffff");
		}),
		setTerrainColors: (t, n) => e((e) => {
			e.currentTerrainColor = t, n !== void 0 && (e.currentTerrainAccentColor = n);
		}),
		setCurrentFarm: (t) => e((e) => {
			e.currentFarm = { ...t };
		}),
		setSelectedPlacedObjectType: (t) => e((e) => {
			e.selectedPlacedObjectType = t;
		}),
		setSelectedModelObjectId: (t) => e((e) => {
			e.selectedModelObjectId = t;
		}),
		setModelUrl: (t) => e((e) => {
			e.currentModelUrl = t;
		}),
		setModelScale: (t) => e((e) => {
			e.currentModelScale = Math.max(.1, Math.min(10, t));
		}),
		setModelColor: (t) => e((e) => {
			e.currentModelColor = t;
		}),
		setSelectedWallId: (t) => e((e) => {
			e.selectedWallId = t, t && (e.selectedTileId = null, e.selectedBlockId = null);
		}),
		setSelectedTileId: (t) => e((e) => {
			e.selectedTileId = t, t && (e.selectedWallId = null, e.selectedBlockId = null);
		}),
		setSelectedBlockId: (t) => e((e) => {
			e.selectedBlockId = t, t && (e.selectedWallId = null, e.selectedTileId = null);
		}),
		setFlagWidth: (t) => e((e) => {
			e.currentFlagWidth = t;
		}),
		setFlagHeight: (t) => e((e) => {
			e.currentFlagHeight = t;
		}),
		setFlagImageUrl: (t) => e((e) => {
			e.currentFlagImageUrl = t;
		}),
		setFlagStyle: (t) => e((e) => {
			e.currentFlagStyle = t;
			let n = cr$1[t];
			e.currentFlagWidth = n.defaultWidth, e.currentFlagHeight = n.defaultHeight;
		}),
		setFireIntensity: (t) => e((e) => {
			e.currentFireIntensity = t;
		}),
		setFireWidth: (t) => e((e) => {
			e.currentFireWidth = t;
		}),
		setFireHeight: (t) => e((e) => {
			e.currentFireHeight = t;
		}),
		setFireColor: (t) => e((e) => {
			e.currentFireColor = t;
		}),
		setObjectRotation: (t) => e((e) => {
			e.currentObjectRotation = t;
		}),
		setObjectPrimaryColor: (t) => e((e) => {
			e.currentObjectPrimaryColor = t;
		}),
		setObjectSecondaryColor: (t) => e((e) => {
			e.currentObjectSecondaryColor = t;
		}),
		setTreeKind: (t) => e((e) => {
			let n = mr[t];
			e.currentTreeKind = t, e.currentObjectPrimaryColor = n.primaryColor, e.currentObjectSecondaryColor = n.secondaryColor;
		}),
		setBillboardText: (t) => e((e) => {
			e.currentBillboardText = t;
		}),
		setBillboardImageUrl: (t) => e((e) => {
			e.currentBillboardImageUrl = t;
		}),
		setBillboardColor: (t) => e((e) => {
			e.currentBillboardColor = t;
		}),
		setBillboardWidth: (t) => e((e) => {
			e.currentBillboardWidth = t;
		}),
		setBillboardHeight: (t) => e((e) => {
			e.currentBillboardHeight = t;
		}),
		setBillboardScale: (t) => e((e) => {
			e.currentBillboardScale = t;
		}),
		setBillboardOffsetY: (t) => e((e) => {
			e.currentBillboardOffsetY = t;
		}),
		setBillboardElevation: (t) => e((e) => {
			e.currentBillboardElevation = t;
		}),
		setBillboardIntensity: (t) => e((e) => {
			e.currentBillboardIntensity = t;
		}),
		setShowSnow: (t) => e((e) => {
			e.showSnow = t, e.weatherEffect = t ? "snow" : "none";
		}),
		setShowFog: (t) => e((e) => {
			e.showFog = t;
		}),
		setFogColor: (t) => e((e) => {
			e.fogColor = t;
		}),
		setWeatherEffect: (t) => e((e) => {
			e.weatherEffect = t, e.showSnow = t === "snow";
		}),
		setClimate: (t) => e((e) => {
			e.climate = t;
		}),
		setWorldSurface: (t) => e((e) => {
			e.worldSurface = t;
		})
	};
}
function Rr() {
	return enableMapSet(), create()(immer((e, t) => ({
		initialized: !1,
		spatialIndex: new xr(),
		meshes: new Map(),
		wallGroups: new Map(),
		tileGroups: new Map(),
		blocks: [],
		wallCategories: new Map(),
		tileCategories: new Map(),
		editMode: "none",
		showGrid: !1,
		gridSize: 100,
		snapToGrid: !0,
		hoverPosition: null,
		currentTileMultiplier: 1,
		currentTileHeight: 0,
		currentTileShape: "box",
		currentTileRotation: 0,
		currentTileMaterialId: null,
		currentCustomTileName: "사용자 지정 바닥",
		currentCustomTileColor: "#8f8f8f",
		currentCustomTileTextureUrl: "",
		currentWallRotation: 0,
		currentWallMaterialId: null,
		currentWallKind: "solid",
		objects: [],
		selectedTileObjectType: "none",
		currentTerrainColor: "#5a7a35",
		currentTerrainAccentColor: "#8fbc5a",
		currentFarm: {},
		selectedPlacedObjectType: "none",
		selectedModelObjectId: "door-basic",
		currentModelUrl: "",
		currentModelScale: 1,
		currentModelColor: "#9b7653",
		selectedWallId: null,
		selectedTileId: null,
		selectedBlockId: null,
		buildingTool: "place",
		currentFlagWidth: 1.5,
		currentFlagHeight: 1,
		currentFlagImageUrl: "",
		currentFlagStyle: "flag",
		currentFireIntensity: 1.5,
		currentFireWidth: 1,
		currentFireHeight: 1.5,
		currentFireColor: "#ff6622",
		currentObjectRotation: 0,
		currentObjectPrimaryColor: "#f7bfd2",
		currentObjectSecondaryColor: "#5e3d30",
		currentTreeKind: "sakura",
		currentBillboardText: "HELLO",
		currentBillboardImageUrl: "",
		currentBillboardColor: "#00ff88",
		currentBillboardWidth: 0,
		currentBillboardHeight: 1.5,
		currentBillboardScale: 1,
		currentBillboardOffsetY: 0,
		currentBillboardElevation: 1,
		currentBillboardIntensity: 2,
		showSnow: !1,
		showFog: !1,
		fogColor: "#cfd8e3",
		weatherEffect: "none",
		climate: "off",
		worldSurface: "ground",
		initializeDefaults: () => e(br),
		...Fr(e, t),
		...Lr(e, t)
	})));
}
var zr = (() => t$6("building"))();
var { useStore: Br, useStoreApi: Vr } = (() => a$5("useBuildingStore", Rr, () => r()?.buildingStore))();
var Hr = (() => new WeakMap())();
var Wr = (() => class e {
	constructor() {
		this.memory = x$5(), this.neutral = x$5(), this.source = this.memory, this.listeners = new Set(), this.active = !1, this.generation = 0, this.revision = 0, this.supplementalGamepad = !1, this.getKeyboard = () => (this.active ? this.source : this.neutral).getKeyboard(), this.getMouse = () => (this.active ? this.source : this.neutral).getMouse(), this.getGamepad = () => this.active ? this.supplementalGamepad ? this.memory.getGamepad() : this.source.getGamepad?.() ?? this.memory.getGamepad() : this.neutral.getGamepad(), this.getTouch = () => (this.active ? this.source.getTouch?.() : void 0) ?? this.neutral.getTouch(), this.updateKeyboard = (e) => this.write((t) => t.updateKeyboard(e)), this.updateMouse = (e) => this.write((t) => t.updateMouse(e)), this.updateGamepad = (e) => this.write((t) => {
			t.getGamepad && t.updateGamepad && !this.supplementalGamepad ? t.updateGamepad(e) : (this.supplementalGamepad = !0, this.memory.updateGamepad(e));
		}), this.updateTouch = (e) => this.write((t) => t.updateTouch?.(e)), this.subscribe = (e) => {
			let t = { listener: e };
			return this.listeners.add(t), this.notify(e, this.snapshot()), () => {
				this.listeners.delete(t);
			};
		};
	}
	activate(t = this.memory) {
		if (t === this) t = this.memory;
		else if (t instanceof e) throw Error("A world input port cannot be used as another world's source");
		if (this.active && t === this.source) return;
		let n = Hr.get(t);
		if (n && n !== this) throw Error("An input backend cannot be owned by two active worlds");
		this.suspend(), this.source = t, this.active = !0, Hr.set(t, this);
		let r = ++this.generation;
		try {
			let e = this.revision, n = t.subscribe?.(() => {
				this.active && this.generation === r && this.emit();
			});
			this.active && this.generation === r ? this.unsubscribe = n : n?.(), this.active && this.generation === r && e === this.revision && this.emit();
		} catch (e) {
			throw this.suspend(), e;
		}
	}
	suspend() {
		if (!this.active) return;
		let e = this.source, t = this.unsubscribe;
		this.active = !1, this.generation++, this.unsubscribe = void 0, this.attempt(() => t?.()), this.attempt(() => e.updateKeyboard(this.neutral.getKeyboard())), this.attempt(() => e.updateMouse({
			...this.neutral.getMouse(),
			hasArrived: !1
		})), this.attempt(() => e.updateGamepad?.({
			...this.neutral.getGamepad(),
			buttons: Object.fromEntries(Object.keys(e.getGamepad?.().buttons ?? {}).map((e) => [e, !1]))
		})), this.attempt(() => e.updateTouch?.(this.neutral.getTouch())), this.memory.updateGamepad({
			...this.neutral.getGamepad(),
			buttons: Object.fromEntries(Object.keys(this.memory.getGamepad().buttons).map((e) => [e, !1]))
		}), this.supplementalGamepad = !1, Hr.delete(e), this.emit();
	}
	getStats() {
		return {
			active: this.active,
			subscribers: this.listeners.size,
			sourceSubscriptions: Number(!!this.unsubscribe),
			revision: this.revision
		};
	}
	write(e) {
		if (!this.active) return;
		let t = this.revision;
		e(this.source), this.active && t === this.revision && this.emit();
	}
	snapshot() {
		return {
			keyboard: this.getKeyboard(),
			mouse: this.getMouse(),
			gamepad: this.getGamepad(),
			touch: this.getTouch()
		};
	}
	notify(e, t) {
		this.attempt(() => e(t));
	}
	attempt(e) {
		try {
			e();
		} catch (e) {
			i$9.error("World input backend callback failed", e instanceof Error ? e : String(e));
		}
	}
	emit() {
		this.revision++;
		let e = this.generation, t = this.snapshot();
		for (let n of [...this.listeners]) {
			if (e !== this.generation) break;
			this.listeners.has(n) && this.notify(n.listener, t);
		}
	}
})();
var Gr = (() => new WeakMap())();
function Kr(e) {
	let t = Gr.get(e);
	return t || (t = {
		linearDamping: NaN,
		rotationMask: -1,
		gravityScale: NaN
	}, Gr.set(e, t)), t;
}
function qr(e, t) {
	let n = Kr(e);
	n.linearDamping !== t && (n.linearDamping = t, e.setLinearDamping(t));
}
function Jr(e, t, n, r) {
	let i = Kr(e), a = !!t | (n ? 2 : 0) | (r ? 4 : 0);
	i.rotationMask !== a && (i.rotationMask = a, e.setEnabledRotations(t, n, r, !1));
}
function Yr(e, t) {
	let n = Kr(e);
	n.gravityScale !== t && (n.gravityScale = t, e.setGravityScale(t, !1));
}
var Xr = (() => class {
	constructor(e) {
		this.config = e;
	}
	applyGravity(e, t) {
		if (!e.current) return;
		let { modeType: n } = t;
		switch (n) {
			case "character":
				this.applyCharacterGravity(e, t);
				break;
			case "airplane":
				this.applyAirplaneGravity(e);
				break;
			case "vehicle":
				this.applyVehicleGravity(e);
				break;
			default: this.applyCharacterGravity(e, t);
		}
	}
	applyCharacterGravity(e, t) {
		let { gameStates: { isJumping: n, isFalling: r } } = t, { jumpGravityScale: i = 1.5, normalGravityScale: a = 1 } = this.config;
		n || r ? Yr(e.current, i) : Yr(e.current, a);
	}
	applyAirplaneGravity(e) {
		let { gravityScale: t = .3 } = this.config;
		Yr(e.current, t);
	}
	applyVehicleGravity(e) {
		let { normalGravityScale: t = 1 } = this.config;
		Yr(e.current, t);
	}
})();
function Zr(e, t) {
	return !!(e >>> 16 & t & 65535) && !!(t >>> 16 & e & 65535);
}
var Qr = (() => class {
	constructor() {
		this.supported = !1, this.solverContact = !1, this.minimumUp = Math.SQRT1_2, this.tolerance = .03, this.velocity = new Vector3(), this.supportVelocity = new Vector3(), this.normal = new Vector3(), this.point1 = new Vector3(), this.point2 = new Vector3(), this.castDirection = new Vector3(0, -1, 0), this.zero = new Vector3(), this.rotation = new Quaternion(), this.otherRotation = new Quaternion(), this.supportRay = {
			origin: new Vector3(),
			dir: new Vector3(),
			pointAt(e) {
				return this.origin.clone().addScaledVector(this.dir, e);
			}
		}, this.inspectManifold = (e, t) => {
			if (this.supported || !this.collider || !this.other || e.numSolverContacts() === 0 || (this.otherRotation.copy(this.other.rotation()), this.normal.copy(t ? e.localNormal1() : e.localNormal2()).applyQuaternion(this.otherRotation).negate(), -this.normal.y < this.minimumUp)) return;
			this.solverContact = !0, this.castDirection.copy(this.normal), this.rotation.copy(this.collider.rotation());
			let n = this.collider.translation(), r = this.other.translation();
			for (let i = 0; i < e.numContacts(); i++) {
				if (this.normal.copy(this.castDirection), e.contactDist(i) > this.tolerance) continue;
				let a = t ? e.localContactPoint2(i) : e.localContactPoint1(i), o = t ? e.localContactPoint1(i) : e.localContactPoint2(i);
				if (!a || !o) continue;
				if (this.point1.copy(a).applyQuaternion(this.rotation).add(n), this.point2.copy(o).applyQuaternion(this.otherRotation).add(r), this.point1.distanceToSquared(this.point2) <= this.tolerance * this.tolerance && this.supportsVelocity()) {
					this.supported = !0;
					return;
				}
				let s = this.tolerance + Math.max(0, -e.contactDist(i));
				this.supportRay.dir.copy(this.castDirection), this.supportRay.origin.copy(this.point1).addScaledVector(this.castDirection, -s);
				let c = this.other.castRayAndGetNormal(this.supportRay, s + this.tolerance, !1);
				if (c) {
					if (this.normal.copy(c.normal).negate(), -this.normal.y < this.minimumUp) continue;
					let e = "timeOfImpact" in c ? c.timeOfImpact : c.toi;
					if (this.point2.copy(this.supportRay.origin).addScaledVector(this.supportRay.dir, e), this.supportsVelocity()) {
						this.supported = !0;
						return;
					}
				}
			}
		}, this.inspectOther = (e) => {
			if (this.supported || !this.world || !this.body || !this.collider || e.isSensor() || !e.isEnabled() || e.parent()?.isEnabled() === !1 || this.filter && !this.filter(this.collider, e) || !Zr(this.collider.collisionGroups(), e.collisionGroups()) || !Zr(this.collider.solverGroups(), e.solverGroups()) || (this.other = e, this.solverContact = !1, this.world.contactPair(this.collider, e, this.inspectManifold), this.supported || !this.solverContact)) return;
			let t = this.collider.contactCollider(e, this.tolerance);
			if (t && t.distance <= this.tolerance) this.normal.copy(t.normal1), this.point1.copy(t.point1), this.point2.copy(t.point2);
			else {
				let t = this.collider.castCollider, n = t.length === 5 ? t.call(this.collider, this.castDirection, e, this.zero, this.tolerance, !0) : t.call(this.collider, this.castDirection, e, this.zero, 0, this.tolerance, !0);
				if (!n) return;
				this.rotation.copy(this.collider.rotation()), this.normal.copy(n.normal1).applyQuaternion(this.rotation), this.point1.copy(n.witness1).applyQuaternion(this.rotation).add(this.collider.translation()), this.rotation.copy(e.rotation()), this.point2.copy(n.witness2).applyQuaternion(this.rotation).add(e.translation());
			}
			-this.normal.y < this.minimumUp || (this.supported = this.supportsVelocity());
		};
	}
	pointVelocity(e, t, n) {
		if (!e) return n.set(0, 0, 0);
		let r = e.linvel(), i = e.angvel(), a = e.worldCom(), o = t.x - a.x, s = t.y - a.y, c = t.z - a.z;
		return n.set(r.x + i.y * c - i.z * s, r.y + i.z * o - i.x * c, r.z + i.x * s - i.y * o);
	}
	supportsVelocity() {
		if (!this.body || !this.other) return !1;
		let e = this.pointVelocity(this.body, this.point1, this.velocity), t = this.pointVelocity(this.other.parent(), this.point2, this.supportVelocity);
		return -(e.x - t.x) * this.normal.x - (e.y - t.y) * this.normal.y - (e.z - t.z) * this.normal.z <= .2;
	}
	read(e, t, n, r) {
		if (!e || !t.isValid() || !t.isEnabled() || e.getRigidBody(t.handle) !== t) return !1;
		e.propagateModifiedBodyPositionsToColliders();
		let i = n.maxGroundSlopeAngle ?? Math.PI / 4, a = n.groundContactTolerance ?? .03;
		this.minimumUp = Math.cos(Number.isFinite(i) ? Math.max(0, Math.min(Math.PI / 2, i)) : Math.PI / 4), this.tolerance = Number.isFinite(a) ? Math.max(0, a) : .03, this.world = e, this.body = t, this.filter = r, this.supported = !1;
		try {
			for (let n = 0; n < t.numColliders() && !this.supported; n++) {
				let r = t.collider(n);
				!r.isSensor() && r.isEnabled() && (this.collider = r, e.contactPairsWith(r, this.inspectOther));
			}
			return this.supported;
		} finally {
			this.world = void 0, this.body = void 0, this.collider = void 0, this.other = void 0, this.filter = void 0;
		}
	}
})();
var $r = (() => 100)();
var ei = (() => 1e3)();
var ti = (() => 10)();
function ni() {
	let e = new Map(), t = Array.from({ length: ti }, () => new n$4.Vector3());
	return {
		getTempVector: (e) => {
			let n = t[e % ti];
			return n ? n.set(0, 0, 0) : new n$4.Vector3();
		},
		getCached: (t, n) => {
			if (!e.has(t)) {
				if (e.size >= $r) {
					let t = e.keys().next().value;
					t !== void 0 && e.delete(t);
				}
				e.set(t, n());
			}
			return e.get(t);
		},
		clear: () => e.clear(),
		getStats: () => ({
			cacheSize: e.size,
			tempVectorCount: ti
		})
	};
}
var X$4 = (() => new Map())();
var ri = (() => ((e) => {
	let t = Math.round(e * 100) / 100;
	if (!X$4.has(t)) {
		if (X$4.size >= ei) {
			let e = X$4.keys().next().value;
			e !== void 0 && X$4.delete(e);
		}
		X$4.set(t, {
			sin: Math.sin(e),
			cos: Math.cos(e)
		});
	}
	return X$4.get(t);
}))();
var ii = (() => (() => X$4.clear()))();
var ai = (() => (() => ({
	size: X$4.size,
	maxSize: ei,
	coverage: `${(X$4.size / ei * 100).toFixed(1)}%`
})))();
var li$1 = (() => class e {
	constructor() {
		this.vectorCaches = new Map();
	}
	static getInstance() {
		return this.instance ??= new e();
	}
	getVectorCache(e) {
		return this.vectorCaches.get(e) ?? (this.vectorCaches.set(e, ni()), this.vectorCaches.get(e));
	}
	clearAll() {
		this.vectorCaches.forEach((e) => e.clear()), ii();
	}
	getStats() {
		return {
			vectorCaches: Array.from(this.vectorCaches.entries()).map(([e, t]) => ({
				id: e,
				...t.getStats()
			})),
			trigCache: ai()
		};
	}
})();
function vi(e, t, n) {
	let r = e.x - t.x, i = e.y - t.y, a = e.z - t.z;
	return Math.sqrt(r * r + (n ? i * i : 0) + a * a);
}
function Ai(e, t, n, r = !0) {
	let i = t?.connected ? t.leftStick : void 0, a = i && Number.isFinite(i.x) ? Math.max(-1, Math.min(1, i.x)) : 0, o = i && Number.isFinite(i.y) ? Math.max(-1, Math.min(1, i.y)) : 0;
	return n.set(Number(e.rightward) - Number(e.leftward) + a, Number(e.forward) - Number(e.backward) - o), r && n.lengthSq() > 1 ? n.normalize() : r || n.set(Math.max(-1, Math.min(1, n.x)), Math.max(-1, Math.min(1, n.y))), n;
}
var ji = (() => 1 / 60)();
var Mi = (() => 4)();
function Ni(e) {
	return e === void 0 || !Number.isFinite(e) ? 1 : Math.min(Math.max(e / ji, 0), Mi);
}
var Pi = (() => class {
	constructor(e = {}, t = N$6(), n = r$4) {
		this.clickNavigation = n, this.memoManager = li$1.getInstance(), this.vectorCache = this.memoManager.getVectorCache("direction"), this.tempEuler = new n$4.Euler(), this.tempQuaternion = new n$4.Quaternion(), this.targetQuaternion = new n$4.Quaternion(), this.cameraForward = new n$4.Vector3(), this.cameraRight = new n$4.Vector3(), this.desiredMovement = new n$4.Vector3(), this.movementAxes = new n$4.Vector2(), this.upAxis = new n$4.Vector3(0, 1, 0), this.inputBackend = t, this.config = e;
	}
	updateDirection(e, t, n, r) {
		let { modeType: i } = e;
		switch (i) {
			case "character":
				this.updateCharacterDirection(e, t, n);
				break;
			case "vehicle":
				this.updateVehicleDirection(e, t, n);
				break;
			case "airplane":
				this.updateAirplaneDirection(e, r, t, n);
				break;
			default: this.updateCharacterDirection(e, t, n);
		}
	}
	updateCharacterDirection(e, t, n) {
		let { activeState: r } = e, i = this.getKeyboard(n), a = this.getMouse(n);
		a.isActive ? this.handleMouseDirection(r, a, this.config, n) : this.handleKeyboardDirection(r, i, this.config, t, n);
	}
	updateVehicleDirection(e, t, n) {
		let { activeState: r } = e, i = this.getKeyboard(n), a = this.getAxes(i, n, !1), o = a.x, s = a.y, c = Ni(n?.delta ?? e.delta);
		r.euler.y -= Math.PI / 64 * o * c;
		let { sin: l, cos: u } = ri(r.euler.y);
		r.direction.set(l * s, 0, u * s), r.dir.copy(r.direction);
	}
	updateAirplaneDirection(e, t, n, r) {
		let { activeState: i } = e, a = this.getKeyboard(r), { shift: o, space: s } = a, { angleDelta: c = {
			x: .02,
			y: .02,
			z: .02
		}, maxAngle: l = {
			x: Math.PI / 6,
			y: Math.PI,
			z: Math.PI / 6
		}, accelRatio: u = 1.5 } = this.config || {};
		if (!t?.current) return;
		let d = 1;
		o && (d *= u), s && (d *= 1.5);
		let f = this.getAxes(a, r, !1), p = -f.y, m = -f.x, h = Ni(r?.delta ?? e.delta);
		n === "chase" ? i.euler.y += m * c.y * .5 * h : i.euler.y += m * c.y * h, this.applyAirplaneRotation(t.current, p, m, l, i, h), i.direction.set(Math.sin(i.euler.y) * d, -p * d, Math.cos(i.euler.y) * d), i.dir.copy(i.direction).normalize();
	}
	getKeyboard(e) {
		return e?.inputRef?.current?.keyboard ?? this.inputBackend.getKeyboard();
	}
	getMouse(e) {
		return e?.inputRef?.current?.mouse ?? this.inputBackend.getMouse();
	}
	getAxes(e, t, n = !0) {
		return Ai(e, t?.inputRef ? t.inputRef.current.gamepad : this.inputBackend.getGamepad?.(), this.movementAxes, n);
	}
	applyAirplaneRotation(e, t, n, r, i, a = 1) {
		let o = r.x * t, s = -r.z * n, c = e.rotation.x, l = e.rotation.z, u = r.x, d = r.z, f = c + o, p = l + s;
		f < -u ? f = -u : f > u && (f = u), p < -d ? p = -d : p > d && (p = d), i.euler.x = f, i.euler.z = p, this.tempEuler.set(f, 0, p), this.tempQuaternion.setFromEuler(e.rotation), this.targetQuaternion.setFromEuler(this.tempEuler), this.tempQuaternion.slerp(this.targetQuaternion, 1 - .8 ** a), e.setRotationFromQuaternion(this.tempQuaternion);
	}
	handleMouseDirection(e, t, n, r) {
		if (this.syncClickNavigationTarget(t, r), !t.isActive) {
			e.dir.set(0, 0, 0), e.direction.set(0, 0, 0);
			return;
		}
		if (r?.rigidBodyRef.current) {
			let n = r.rigidBodyRef.current.translation(), i = this.vectorCache.getTempVector(0);
			if (i.set(n.x, n.y, n.z), this.clickNavigation.getClickNavigationRoute().length === 0 && vi(i, t.target, !1) < 1) {
				r.setMouseInput?.({
					isActive: !1,
					shouldRun: !1,
					hasArrived: !0
				}), e.dir.set(0, 0, 0), e.direction.set(0, 0, 0);
				return;
			}
			t.angle = Math.atan2(t.target.z - n.z, t.target.x - n.x);
		}
		this.applyMouseRotation(e, t, n);
	}
	syncClickNavigationTarget(e, t) {
		if (this.clickNavigation.getClickNavigationRoute().length === 0) return;
		let n = this.vectorCache.getTempVector(3), r = t?.rigidBodyRef?.current;
		if (r) {
			let e = r.translation();
			n.set(e.x, e.y, e.z);
		} else n.copy(t?.inputRef.current.mouse.target ?? e.target);
		let i = this.clickNavigation.consumeReachedClickNavigationWaypoint(n), { shouldRun: a } = this.clickNavigation.getClickNavigationSettings();
		if (!i) {
			t?.setMouseInput?.({
				isActive: !1,
				shouldRun: !1,
				hasArrived: !0
			}), e.isActive = !1, e.shouldRun = !1;
			return;
		}
		let o = Math.atan2(i.z - n.z, i.x - n.x);
		if (e.isActive && e.shouldRun === a && e.target.equals(i)) {
			e.angle = o;
			return;
		}
		t?.setMouseInput?.({
			target: i,
			angle: o,
			position: new n$4.Vector2(i.x, i.z),
			isActive: !0,
			shouldRun: a
		}), e.target = i, e.angle = o, e.isActive = !0, e.shouldRun = a;
	}
	applyMouseRotation(e, t, n) {
		e.euler.y = Math.PI / 2 - t.angle;
		let { sin: r, cos: i } = ri(e.euler.y);
		e.dir.set(-r, 0, -i), e.direction.copy(e.dir);
	}
	handleKeyboardDirection(e, t, n, r, i) {
		let a = this.resolveKeyboardMovementDirection(t, i);
		if (!a) {
			e.dir.set(0, 0, 0), e.direction.set(0, 0, 0);
			return;
		}
		e.dir.copy(a).multiplyScalar(-1), e.euler.y = Math.atan2(a.x, a.z), e.direction.copy(e.dir);
	}
	resolveKeyboardMovementDirection(e, t) {
		let n = this.getAxes(e, t), r = n.y, i = n.x;
		if (r === 0 && i === 0) return null;
		let a = this.desiredMovement.set(0, 0, 0), o = t?.state?.camera;
		return o && (o.getWorldDirection(this.cameraForward), this.cameraForward.y = 0, this.cameraForward.lengthSq() > 1e-6 && (this.cameraForward.normalize(), this.cameraRight.crossVectors(this.cameraForward, this.upAxis).normalize(), a.addScaledVector(this.cameraForward, r), a.addScaledVector(this.cameraRight, i))), a.lengthSq() <= 1e-6 && a.set(i, 0, -r), a;
	}
	dispose() {}
})();
var Fi$1 = (() => class {
	constructor() {
		this.bodyPlaced = !1, this.refs = {
			activeState: {
				position: new n$4.Vector3(),
				quaternion: new n$4.Quaternion(),
				euler: new n$4.Euler(),
				velocity: new n$4.Vector3(),
				direction: new n$4.Vector3(),
				dir: new n$4.Vector3(),
				angular: new n$4.Vector3(),
				isGround: !1
			},
			gameStates: {
				canRide: !1,
				isRiding: !1,
				isJumping: !1,
				isFalling: !1,
				isMoving: !1,
				isRunning: !1,
				isNotMoving: !0,
				isNotRunning: !0,
				isOnTheGround: !0,
				nearbyRideable: void 0,
				currentRideable: void 0,
				rideableDistance: void 0
			}
		};
	}
	getActiveState() {
		return this.refs.activeState;
	}
	getGameStates() {
		return this.refs.gameStates;
	}
	getState() {
		return this.refs;
	}
	claimActiveBody() {
		let e = this.bodyPlaced;
		return this.bodyPlaced = !0, e;
	}
	updateActiveState(e) {
		let t = this.refs.activeState;
		if (e.position && t.position.set(e.position.x, e.position.y, e.position.z), e.velocity && t.velocity.set(e.velocity.x, e.velocity.y, e.velocity.z), e.direction && t.direction.set(e.direction.x, e.direction.y, e.direction.z), e.dir && t.dir.set(e.dir.x, e.dir.y, e.dir.z), e.angular && t.angular.set(e.angular.x, e.angular.y, e.angular.z), e.quaternion) {
			let { x: n, y: r, z: i, w: a } = e.quaternion;
			t.quaternion.set(n, r, i, a);
		}
		if (e.euler) {
			let { x: n, y: r, z: i } = e.euler;
			t.euler.set(n, r, i, e.euler.order ?? t.euler.order);
		}
		e.isGround !== void 0 && (t.isGround = e.isGround);
	}
	updateGameStates(e) {
		Object.assign(this.refs.gameStates, e);
	}
	resetActiveState() {
		this.bodyPlaced = !1, this.refs.activeState.position.set(0, 0, 0), this.refs.activeState.quaternion.identity(), this.refs.activeState.euler.set(0, 0, 0), this.refs.activeState.velocity.set(0, 0, 0), this.refs.activeState.direction.set(0, 0, 0), this.refs.activeState.dir.set(0, 0, 0), this.refs.activeState.angular.set(0, 0, 0), this.refs.activeState.isGround = !1;
	}
	resetGameStates() {
		this.refs.gameStates.canRide = !1, this.refs.gameStates.isRiding = !1, this.refs.gameStates.isJumping = !1, this.refs.gameStates.isFalling = !1, this.refs.gameStates.isMoving = !1, this.refs.gameStates.isRunning = !1, this.refs.gameStates.isNotMoving = !0, this.refs.gameStates.isNotRunning = !0, this.refs.gameStates.isOnTheGround = !0, this.refs.gameStates.nearbyRideable = void 0, this.refs.gameStates.currentRideable = void 0, this.refs.gameStates.rideableDistance = void 0;
	}
	reset() {
		this.resetActiveState(), this.resetGameStates();
	}
	dispose() {
		this.reset();
	}
})();
var Ii$1 = (() => class {
	constructor(e, t, n = N$6(), r = D$5.getInstance()) {
		this.navigation = r, this.scratchImpulse = {
			x: 0,
			y: 0,
			z: 0
		}, this.scratchLinvel = {
			x: 0,
			y: 0,
			z: 0
		}, this.wasMouseActive = !1, this.stateManager = t ?? new Fi$1(), this.inputBackend = n, this.config = e;
	}
	applyImpulse(e, t, n) {
		if (!e.current) return;
		let { modeType: r } = t;
		switch (r) {
			case "character":
				this.applyCharacterImpulse(e, t, n);
				break;
			case "vehicle":
				this.applyVehicleImpulse(e, t, n);
				break;
			case "airplane":
				this.applyAirplaneImpulse(e, t);
				break;
			default: this.applyCharacterImpulse(e, t, n);
		}
	}
	applyCharacterImpulse(e, t, n) {
		let { gameStates: { isMoving: r, isRunning: i, isOnTheGround: a, isJumping: o }, activeState: s } = t, { walkSpeed: c = 10, runSpeed: l = 20, jumpSpeed: u = 15 } = this.config;
		if (o && a) {
			let t = e.current.linvel();
			this.scratchLinvel.x = t.x, this.scratchLinvel.y = u, this.scratchLinvel.z = t.z, e.current.setLinvel(this.scratchLinvel, !0), this.stateManager.getActiveState().isGround = !1, this.stateManager.updateGameStates({ isOnTheGround: !1 });
		}
		let d = n?.inputRef?.current.mouse.isActive ?? t.mouse.isActive, f = this.wasMouseActive && !d;
		this.wasMouseActive = d;
		let p = t.keyboard;
		if (f && !(p.forward || p.backward || p.leftward || p.rightward || t.gamepad?.connected && t.gamepad.leftStick.lengthSq() > 0)) {
			this.scratchLinvel.x = 0, this.scratchLinvel.y = e.current.linvel().y, this.scratchLinvel.z = 0, e.current.setLinvel(this.scratchLinvel, !0);
			return;
		}
		if (r) {
			let t = i ? l : c, r = s.dir, a = s.velocity, o = e.current.mass(), u = -r.x * t, d = -r.z * t;
			if (!this.canMoveForward(e.current, u, d, n)) {
				this.scratchLinvel.x = 0, this.scratchLinvel.y = e.current.linvel().y, this.scratchLinvel.z = 0, e.current.setLinvel(this.scratchLinvel, !0);
				return;
			}
			let f = u - a.x, p = d - a.z;
			this.scratchImpulse.x = f * o, this.scratchImpulse.y = 0, this.scratchImpulse.z = p * o, e.current.applyImpulse(this.scratchImpulse, !0);
		}
	}
	canMoveForward(e, t, n, r) {
		if (!this.navigation.hasNavigationConstraints()) return !0;
		let i = Math.sqrt(t * t + n * n);
		if (i <= 1e-4 || typeof e.translation != "function") return !0;
		let a = e.translation(), { cellSize: o } = this.navigation.getGridDimensions(), s = Math.max(.45, Math.min(o * .75, i * .08)), c = t / i, l = n / i, u = a.x + c * s, d = a.z + l * s, f = Math.max(0, r?.colliderSize?.radius ?? this.config.navigationAgentRadius ?? .35);
		return this.navigation.canTraverseSegment(a.x, a.z, u, d, {
			agentRadius: f,
			ignoreStart: !0
		});
	}
	applyVehicleImpulse(e, t, n) {
		let { activeState: r } = t, i = this.getKeyboard(n), { maxSpeed: a = 10, accelRatio: o = 2 } = this.config, s = i.shift && !t.mouse.isLookAround, c = e.current.linvel(), l = Math.max(0, a);
		if (c.x * c.x + c.z * c.z < l * l) {
			let t = e.current.mass(), n = s ? o : 1;
			this.scratchImpulse.x = r.dir.x * t * n, this.scratchImpulse.y = 0, this.scratchImpulse.z = r.dir.z * t * n, e.current.applyImpulse(this.scratchImpulse, !0);
		}
	}
	applyAirplaneImpulse(e, t) {
		let { activeState: n } = t, { maxSpeed: r = 20 } = this.config, i = e.current.linvel(), a = Math.max(0, r);
		if (i.x * i.x + i.y * i.y + i.z * i.z < a * a) {
			let t = e.current.mass();
			this.scratchImpulse.x = n.direction.x * t, this.scratchImpulse.y = n.direction.y * t, this.scratchImpulse.z = n.direction.z * t, e.current.applyImpulse(this.scratchImpulse, !0);
		}
	}
	getKeyboard(e) {
		return e?.inputRef?.current?.keyboard ?? this.inputBackend.getKeyboard();
	}
})();
var Li$1 = (() => ({
	isJumping: !1,
	isMoving: !1,
	isRunning: !1,
	lastUpdate: 0
}))();
var Ri = (() => ({
	forcesApplied: 0,
	dampingChanges: 0,
	frameTime: 0
}))();
var zi = (() => -.25)();
function Bi(e) {
	let t = { ...e };
	return e.angleDelta && (t.angleDelta = new n$4.Vector3(e.angleDelta.x, e.angleDelta.y, e.angleDelta.z)), e.maxAngle && (t.maxAngle = new n$4.Vector3(e.maxAngle.x, e.maxAngle.y, e.maxAngle.z)), t;
}
function Vi(e) {
	let t = e;
	return t.calcProp !== void 0 && t.physicsState !== void 0;
}
var Hi = (() => class extends u$6 {
	constructor(e, t = {}, n, r = {}) {
		super(Li$1, Ri, t), this.forceComponents = [], this.isCurrentlyJumping = !1, this.lastJumpPressed = !1, this.lastMovingState = !1, this.lastRunningState = !1, this.groundContact = new Qr(), this.previousMode = null, this.tempQuaternion = new n$4.Quaternion(), this.tempEuler = new n$4.Euler(), this.tempVector = new n$4.Vector3(), this.jumpScratch = new n$4.Vector3(), this.config = Bi(e), this.directionComponent = new Pi(this.config, r.inputAdapter, r.clickNavigation), this.impulseComponent = new Ii$1(this.config, n, r.inputAdapter, r.navigation), this.gravityComponent = new Xr(this.config);
	}
	updateConfig(e) {
		Object.assign(this.config, Bi(e));
	}
	performUpdate(e) {
		if (e.stage === "drive") {
			this.drive(e.calcProp, e.physicsState);
			return;
		}
		this.calculate(e.calcProp, e.physicsState);
	}
	createUpdateArgs(e) {
		if (Vi(e)) return e;
		throw Error("PhysicsSystem requires updateWithArgs().");
	}
	updateMetrics(e) {
		this.state.isJumping = this.isCurrentlyJumping, this.state.isMoving = this.lastMovingState, this.state.isRunning = this.lastRunningState;
	}
	updateWithArgs(e) {
		this.performUpdateWithArgs(e);
	}
	calculate(e, t) {
		if (!t || !e.rigidBodyRef.current) return;
		let n = this.normalizeModeTransition(e, t);
		this.checkGround(e, t), this.applyDrive(e, t, n);
	}
	drive(e, t) {
		if (!t || !e.rigidBodyRef.current) return;
		let n = this.normalizeModeTransition(e, t);
		this.applyDrive(e, t, n);
	}
	resolve(e, t) {
		t && e.rigidBodyRef.current && this.checkGround(e, t);
	}
	applyDrive(e, t, n) {
		let r = t.modeType ?? "character";
		if (e.worldContext?.cameraOption?.focus === !0) {
			this.freezeInput(t), n && this.applyModeRigidBodySettings(e, t, r);
			return;
		}
		switch (this.checkMoving(t), r) {
			case "character":
				this.calculateCharacter(e, t);
				break;
			case "vehicle":
				this.calculateVehicle(e, t);
				break;
			case "airplane": this.calculateAirplane(e, t);
		}
	}
	normalizeModeTransition(e, t) {
		let n = t.modeType ?? "character", r = this.previousMode;
		if (this.previousMode = n, r === null || r === n) return !1;
		let i = t.activeState;
		i.direction.set(0, 0, 0), i.dir.set(0, 0, 0), i.euler.x = 0, i.euler.z = 0, t.gameStates.isJumping = !1, this.isCurrentlyJumping = !1, this.lastJumpPressed = t.keyboard.space;
		let a = e.innerGroupRef?.current;
		return n === "character" ? (this.tempQuaternion.identity(), e.rigidBodyRef.current?.setRotation(this.tempQuaternion, !0), a && a.quaternion.setFromEuler(i.euler), !0) : (a?.rotation.set(0, 0, 0), this.tempEuler.set(0, i.euler.y, 0), this.tempQuaternion.setFromEuler(this.tempEuler), e.rigidBodyRef.current?.setRotation(this.tempQuaternion, !0), !0);
	}
	applyModeRigidBodySettings(e, t, n) {
		let r = e.rigidBodyRef.current;
		if (r) switch (this.gravityComponent.applyGravity(e.rigidBodyRef, t), n) {
			case "character": {
				let { isJumping: e, isFalling: n, isNotMoving: i } = t.gameStates, { linearDamping: a = .9, airDamping: o = .2, stopDamping: s = 1 } = this.config;
				qr(r, e || n ? o : i ? a * s : a), Jr(r, !1, !1, !1);
				break;
			}
			case "vehicle": {
				let { linearDamping: e = .9, brakeRatio: n = e } = this.config;
				qr(r, t.keyboard.space ? n : e), Jr(r, !1, !0, !1);
				break;
			}
			case "airplane": {
				let { linearDamping: e = .2 } = this.config;
				qr(r, e), Jr(r, !1, !1, !1);
				break;
			}
		}
	}
	checkGround(e, t) {
		let { rigidBodyRef: n } = e, r = t.gameStates, i = t.activeState;
		if (!n.current) {
			r.isOnTheGround = !1, i.isGround = !1, r.isFalling = !0;
			return;
		}
		let a = n.current.linvel(), o = n.current.translation(), s = this.groundContact.read(e.physicsWorld, n.current, this.config, e.groundContactFilter), c = !s && a.y < zi;
		s && this.resetJumpState(t), r.isOnTheGround = s, i.isGround = s, r.isFalling = c, this.copyVector3(i.position, o), this.copyVector3(i.velocity, a);
	}
	checkMoving(e) {
		let t = e.gameStates, n = e.keyboard, r = e.mouse, { shift: i, space: a, forward: o, backward: s, leftward: c, rightward: l } = n, u = o || s || c || l || !!(e.gamepad?.connected && e.gamepad.leftStick.lengthSq() > 0), d = u || r.isActive, f = u && i && !r.isLookAround || r.isActive && r.shouldRun;
		e.modeType === "character" && a && !this.lastJumpPressed && t.isOnTheGround && !this.isCurrentlyJumping && (this.isCurrentlyJumping = !0, t.isJumping = !0), this.lastJumpPressed = a, this.updateStateIfChanged("isMoving", d, () => {
			this.lastMovingState = d, t.isMoving = d, t.isNotMoving = !d;
		}), this.updateStateIfChanged("isRunning", f, () => {
			this.lastRunningState = f, t.isRunning = f, t.isNotRunning = !f;
		});
	}
	freezeInput(e) {
		let t = e.gameStates;
		t.isMoving = !1, t.isNotMoving = !0, t.isRunning = !1, t.isNotRunning = !0, t.isJumping = !1, this.isCurrentlyJumping = !1, this.lastJumpPressed = e.keyboard.space, this.lastMovingState = !1, this.lastRunningState = !1;
	}
	resetJumpState(e) {
		this.isCurrentlyJumping = !1, e.gameStates.isJumping = !1;
	}
	calculateCharacter(e, t) {
		let { rigidBodyRef: n, innerGroupRef: r } = e;
		if (this.directionComponent.updateDirection(t, "normal", e), this.impulseComponent.applyImpulse(n, t, e), this.applyModeRigidBodySettings(e, t, "character"), this.updateForces(n, t.delta ?? 0), n.current) r?.current && r.current.quaternion.setFromEuler(t.activeState.euler);
	}
	calculateVehicle(e, t) {
		let { rigidBodyRef: n, innerGroupRef: r } = e;
		if (this.directionComponent.updateDirection(t, "normal", e), this.impulseComponent.applyImpulse(n, t, e), this.applyModeRigidBodySettings(e, t, "vehicle"), this.updateForces(n, t.delta ?? 0), n.current) {
			let e = t.activeState;
			this.tempEuler.set(0, e.euler.y, 0), this.tempQuaternion.setFromEuler(this.tempEuler), n.current.setRotation(this.tempQuaternion, !0), r?.current && (r.current.rotation.y = 0);
		}
	}
	calculateAirplane(e, t) {
		let { rigidBodyRef: n, innerGroupRef: r } = e;
		if (this.directionComponent.updateDirection(t, "normal", e, r), this.impulseComponent.applyImpulse(n, t, e), this.applyModeRigidBodySettings(e, t, "airplane"), this.updateForces(n, t.delta ?? 0), n.current) {
			let e = t.activeState;
			this.tempEuler.set(0, e.euler.y, 0), this.tempQuaternion.setFromEuler(this.tempEuler), n.current.setRotation(this.tempQuaternion, !0);
		}
	}
	addForceComponent(e) {
		this.forceComponents.push(e);
	}
	applyForce(e, t) {
		if (!t) return;
		let n = t.linvel();
		this.tempVector.set(n.x + e.x, n.y + e.y, n.z + e.z), t.setLinvel(this.tempVector, !0);
	}
	calculateMovement(e, t, n, r, i) {
		let a = (i ?? new n$4.Vector3()).set(0, 0, 0), o = e.shift && !e.isLookAround, c = (t.maxSpeed ?? 10) * (o ? 2 : 1);
		return e.forward && (a.z += 1), e.backward && --a.z, e.leftward && (a.x += 1), e.rightward && --a.x, a.length() > 0 && (a.normalize().multiplyScalar(c * r), n.isRunning = o, n.isNotRunning = !o), a;
	}
	calculateJump(e, t, n) {
		return n ? (t.isJumping = !0, this.jumpScratch.set(0, e.jumpSpeed ?? 0, 0)) : this.jumpScratch.set(0, 0, 0);
	}
	updateForces(e, t) {
		if (!e.current || this.forceComponents.length === 0) return;
		let n = e.current;
		for (let e = 0, r = this.forceComponents.length; e < r; e++) {
			let r = this.forceComponents[e];
			r && r.update(n, t);
		}
	}
	copyVector3(e, t) {
		e.set(t.x, t.y, t.z);
	}
	onDispose() {
		this.directionComponent.dispose(), this.forceComponents = [], this.lastJumpPressed = !1, this.previousMode = null;
	}
	updateStateIfChanged(e, t, n) {
		return this.state[e] !== t && (this.state[e] = t, n?.(), !0);
	}
})();
var Ui = (() => class extends Ue$1 {
	constructor() {
		super({ eventLog: !0 }), this.entitySnapshots = new WeakMap();
	}
	buildEngine(e, t, n, r) {
		let i = new Hi(t, {}, n, r);
		return {
			system: i,
			dispose: () => i.dispose()
		};
	}
	executeCommand(e, t, n) {
		t.type === "updateConfig" && e.system.updateConfig(t.data);
	}
	createSnapshot(e) {
		let t = e.system.getState(), n = e.system.getMetrics(), r = this.entitySnapshots.get(e);
		if (!r) return r = {
			...t,
			metrics: { ...n }
		}, this.entitySnapshots.set(e, r), r;
		let i = r;
		return Object.assign(i, t), i.metrics = Object.assign(r.metrics, n), i;
	}
	updateEntity(e, t) {
		let n = this.getEngine(e);
		n && (n.system.updateWithArgs(t), this.notifyListeners(e));
	}
	resolveEntity(e, t) {
		this.getEngine(e)?.system.resolve(t.calcProp, t.physicsState);
	}
})();
var Wi = (() => "gaesup.runtime.motions")();
var ea = (() => ({
	request: (e) => requestAnimationFrame(e),
	cancel: (e) => cancelAnimationFrame(e)
}))();
var ta = (() => class {
	constructor(e, t = ea) {
		this.clock = e, this.frames = t, this.references = 0, this.handle = null, this.lastTimestamp = null, this.generation = 0, this.leaseGeneration = 0, this.suspended = !1, this.drivers = [];
	}
	get consumerCount() {
		return this.references;
	}
	get ownerCount() {
		return +(this.handle !== null || this.drivers.length > 0 && this.references > 0);
	}
	attachDriver() {
		let e = {};
		this.drivers.push(e), this.cancelFrame();
		let t = !1;
		return {
			advance: (n) => {
				t || this.drivers[0] !== e || !this.references || this.suspended || this.clock.advance(n);
			},
			release: () => {
				t || (t = !0, this.drivers.splice(this.drivers.indexOf(e), 1), !this.drivers.length && this.references && !this.suspended && this.schedule());
			}
		};
	}
	acquire() {
		++this.references === 1 && !this.suspended && (this.lastTimestamp = null, this.schedule());
		let e = this.leaseGeneration, t = !1;
		return () => {
			t || e !== this.leaseGeneration || (t = !0, --this.references === 0 && this.cancelFrame());
		};
	}
	stop() {
		this.references = 0, this.leaseGeneration++, this.cancelFrame();
	}
	suspend() {
		this.suspended = !0, this.cancelFrame();
	}
	resume() {
		this.suspended && (this.suspended = !1, this.references && this.schedule());
	}
	cancelFrame() {
		this.handle !== null && this.frames.cancel(this.handle), this.handle = null, this.lastTimestamp = null, this.generation++;
	}
	schedule() {
		if (this.drivers.length || this.frames === ea && (typeof requestAnimationFrame != "function" || typeof cancelAnimationFrame != "function")) return;
		let e = this.generation;
		this.handle = this.frames.request((t) => {
			e === this.generation && this.frame(t, e);
		});
	}
	frame(e, t) {
		if (this.handle = null, !this.references || this.suspended) return;
		let n = this.lastTimestamp;
		this.lastTimestamp = e;
		try {
			n !== null && this.clock.advance(Math.max(0, e - n) / 1e3);
		} catch (e) {
			throw this.stop(), e;
		}
		this.references && !this.suspended && t === this.generation && this.handle === null && this.schedule();
	}
})();
var na = (() => [
	"commands",
	"simulation",
	"physics",
	"postSimulation",
	"publish"
])();
var ra = (() => class {
	constructor(e = {}) {
		this.registrations = new Map(), this.ordered = [], this.nextOrder = 0, this.accumulator = 0, this.advancing = !1, this.tickNumber = 0, this.droppedSeconds = 0, this.report = e.report ?? a$7;
		let t = e.tickRate ?? 60;
		if (this.maxSubSteps = e.maxSubSteps ?? 8, this.maxFrameSeconds = e.maxFrameSeconds ?? .25, !Number.isFinite(t) || t <= 0 || !Number.isSafeInteger(this.maxSubSteps) || this.maxSubSteps < 1 || !Number.isFinite(this.maxFrameSeconds) || this.maxFrameSeconds <= 0) throw RangeError("Invalid fixed clock configuration");
		if (this.deltaSeconds = 1 / t, !Number.isFinite(this.deltaSeconds) || this.deltaSeconds <= 0) throw RangeError("Invalid fixed clock tick duration");
		this.context = {
			tick: 0,
			deltaSeconds: this.deltaSeconds,
			elapsedSeconds: 0
		};
	}
	get tick() {
		return this.tickNumber;
	}
	get elapsedSeconds() {
		return this.tickNumber * this.deltaSeconds;
	}
	get interpolationAlpha() {
		return Math.min(1, this.accumulator / this.deltaSeconds);
	}
	get deferredSeconds() {
		return this.accumulator;
	}
	get discardedSeconds() {
		return this.droppedSeconds;
	}
	get systemCount() {
		return this.registrations.size;
	}
	addSystem(e) {
		return this.acquireSystem(e, {});
	}
	acquireSystem(e, t) {
		let n = this.registrations.get(e.id);
		if (n) {
			if (n.owner !== t || n.system.phase !== e.phase || (n.system.priority ?? 0) !== (e.priority ?? 0)) throw Error(`Clock system already registered: ${e.id}`);
			n.references++;
		} else {
			if (!e.id.trim() || !na.includes(e.phase) || !Number.isFinite(e.priority ?? 0) || typeof e.update != "function") throw TypeError("Invalid clock system");
			n = {
				system: { ...e },
				owner: t,
				references: 1,
				order: this.nextOrder++,
				active: !0,
				errors: o$7()
			}, this.registrations.set(e.id, n), this.ordered = [...this.registrations.values()].sort((e, t) => na.indexOf(e.system.phase) - na.indexOf(t.system.phase) || (e.system.priority ?? 0) - (t.system.priority ?? 0) || e.order - t.order);
		}
		let r = n, i = !1;
		return () => {
			i || (i = !0, !(--r.references > 0) && (r.active = !1, this.registrations.get(r.system.id) === r && this.registrations.delete(r.system.id), this.ordered = this.ordered.filter((e) => e !== r)));
		};
	}
	advance(e) {
		if (!Number.isFinite(e) || e < 0) throw RangeError("Frame duration must be finite and nonnegative");
		if (this.advancing) throw Error("Clock advancement is not reentrant");
		this.droppedSeconds += Math.max(0, e - this.maxFrameSeconds), this.accumulator += Math.min(e, this.maxFrameSeconds), this.advancing = !0;
		let t = 0;
		try {
			for (; this.accumulator + this.deltaSeconds * 1e-9 >= this.deltaSeconds && t < this.maxSubSteps;) this.accumulator = Math.max(0, this.accumulator - this.deltaSeconds), this.runTick(), t++;
			return this.accumulator > this.maxFrameSeconds && (this.droppedSeconds += this.accumulator - this.maxFrameSeconds, this.accumulator = this.maxFrameSeconds), t;
		} finally {
			this.advancing = !1;
		}
	}
	stepTicks(e = 1) {
		if (!Number.isSafeInteger(e) || e < 0) throw RangeError("Tick count must be a nonnegative safe integer");
		if (this.advancing) throw Error("Clock advancement is not reentrant");
		this.advancing = !0;
		try {
			for (let t = 0; t < e; t++) this.runTick();
		} finally {
			this.advancing = !1;
		}
	}
	runTick() {
		if (this.tickNumber === 2 ** 53 - 1) throw RangeError("Clock tick capacity exceeded");
		this.tickNumber++;
		let e = this.context;
		e.tick = this.tickNumber, e.elapsedSeconds = this.elapsedSeconds;
		let t = this.ordered;
		for (let n of t) if (n.active) try {
			n.system.update(e);
		} catch (t) {
			s$6(n.errors, e.elapsedSeconds * 1e3, t, {
				source: `clock:${n.system.phase}`,
				label: n.system.id
			}, this.report);
		}
	}
})();
var ia = (() => new WeakMap())();
var aa = (() => "gaesup.runtime.time-store")();
function oa(e, t) {
	let n = ia.get(e);
	if (!n) {
		let r = new ra(t ? { report: t } : {});
		r.addSystem({
			id: "time",
			phase: "simulation",
			update: (t) => e.getState().tick(t.deltaSeconds * 1e3)
		}), n = new ta(r), ia.set(e, n);
	}
	return n;
}
var sa = (() => null)();
function ca() {
	return sa ||= new Fi$1(), sa;
}
var la = (() => new WeakMap())();
function ua(e) {
	let t = la.get(e);
	if (!t) {
		let n = new Set(), r = 0;
		t = {
			subscribe: (e) => (n.add(e), () => {
				n.delete(e);
			}),
			getRevision: () => r,
			notify: () => {
				r++, n.forEach((e) => e());
			}
		}, la.set(e, t);
	}
	return t;
}
function da() {
	return r()?.stateManager ?? ca();
}
function fa() {
	let e = da(), t = ua(e);
	useSyncExternalStore(t.subscribe, t.getRevision, t.getRevision);
	let n = useCallback((n) => {
		e.updateActiveState(n), t.notify();
	}, [e, t]), r = useCallback((n) => {
		e.updateGameStates(n), t.notify();
	}, [e, t]), i = useCallback(() => {
		e.resetActiveState(), t.notify();
	}, [e, t]), a = useCallback(() => {
		e.resetGameStates(), t.notify();
	}, [e, t]);
	return {
		activeState: e.getActiveState(),
		gameStates: e.getGameStates(),
		updateActiveState: n,
		updateGameStates: r,
		resetActiveState: i,
		resetGameStates: a
	};
}
function pa() {
	return Be$1.getOrCreateFor(Ze);
}
function ma() {
	let e = r();
	return i$10(), e ? e.isActive() ? e.animationBridge : null : pa();
}
function ka() {
	let e = r(), t = i$10();
	return useMemo(() => e ? e.isActive() ? e.motionBridge : null : Be$1.getOrCreateFor(_t$1), [e, t]);
}
var xo$1 = (() => ((e, t, n) => e + (t - e) * n))();
var So$1 = (() => ({
	blend: 0,
	profile: {}
}))();
var Co$1 = (() => ((e) => !!(e.isDirectionalLight || e.isHemisphereLight || e.isAmbientLight)))();
var wo$1 = (() => class {
	constructor(e) {
		this.scene = e, this.zones = new Map(), this.weather = null, this.bases = null, this.environment = 1, this.appliedEnvironment = 1, this.background = null, this.appliedBackground = new n$4.Color(), this.sky = new n$4.Color(), this.ground = new n$4.Color();
	}
	blend() {
		let e = 0;
		for (let t of this.zones.values()) e = Math.max(e, t.blend);
		return e;
	}
	setWeather(e) {
		this.weather = e;
	}
	apply() {
		let e;
		for (let t of this.zones.values()) t.blend > 0 && (!e || t.blend > e.blend) && (e = t);
		let t = this.weather;
		if (!e && !t) {
			this.restore();
			return;
		}
		let n = this.bases ?? this.capture(), { blend: r, profile: i } = e ?? So$1;
		for (let e of n) {
			let n = e.light;
			this.adopt(e);
			let a = t && n.userData.weather !== !1 ? t : null;
			n.color.copy(e.color), n.isDirectionalLight ? (n.intensity = e.intensity * xo$1(1, i.sun ?? 1, r) * (a?.sun ?? 1), a && n.color.lerp(a.tint, a.tintAmount * .5)) : (n.intensity = e.intensity * xo$1(1, i.fill ?? 1, r) * (a?.fill ?? 1), i.sky !== void 0 && n.color.lerp(this.sky.set(i.sky), r), a && n.color.lerp(a.tint, a.tintAmount), n.groundColor && e.ground && (n.groundColor.copy(e.ground), i.ground !== void 0 && n.groundColor.lerp(this.ground.set(i.ground), r))), e.applied = n.intensity, e.appliedColor.copy(n.color);
		}
		this.scene.environmentIntensity !== this.appliedEnvironment && (this.environment = this.scene.environmentIntensity), this.scene.environmentIntensity = this.environment * xo$1(1, i.environment ?? 1, r) * (t?.environment ?? 1), this.appliedEnvironment = this.scene.environmentIntensity, this.applyBackground(t);
	}
	refresh() {
		if (!this.bases) return;
		let e = new Map(this.bases.map((e) => [e.light, e])), t = [];
		this.scene.traverse((n) => {
			let r = n;
			Co$1(r) && t.push(e.get(r) ?? this.baseOf(r));
		}), this.bases = t;
	}
	adopt(e) {
		e.light.intensity !== e.applied && (e.intensity = e.light.intensity), e.light.color.equals(e.appliedColor) || e.color.copy(e.light.color);
	}
	applyBackground(e) {
		let t = this.scene.background;
		if (t?.isColor) {
			if (!e) {
				this.background && t.equals(this.appliedBackground) && t.copy(this.background), this.background = null;
				return;
			}
			this.background ? t.equals(this.appliedBackground) || this.background.copy(t) : this.background = t.clone(), t.copy(this.background).lerp(e.sky, e.skyAmount), this.appliedBackground.copy(t);
		}
	}
	restore() {
		if (this.bases) {
			for (let e of this.bases) {
				let t = e.light;
				t.intensity === e.applied && (t.intensity = e.intensity), t.color.equals(e.appliedColor) && t.color.copy(e.color), e.ground && t.groundColor?.copy(e.ground);
			}
			this.scene.environmentIntensity === this.appliedEnvironment && (this.scene.environmentIntensity = this.environment), this.applyBackground(null), this.bases = null;
		}
	}
	baseOf(e) {
		return {
			light: e,
			intensity: e.intensity,
			color: e.color.clone(),
			ground: e.groundColor?.clone() ?? null,
			applied: e.intensity,
			appliedColor: e.color.clone()
		};
	}
	capture() {
		let e = [];
		return this.scene.traverse((t) => {
			let n = t;
			Co$1(n) && e.push(this.baseOf(n));
		}), this.environment = this.appliedEnvironment = this.scene.environmentIntensity, this.bases = e, e;
	}
})();
var To = (() => new WeakMap())();
function Eo(e) {
	let t = To.get(e);
	return t || (t = new wo$1(e), To.set(e, t)), t;
}
function rs(e) {
	return e?.inputAdapter ?? null;
}
function is() {
	return rs(r()) ?? N$6();
}
var e$5 = (() => class e {
	constructor(e = {}) {
		if (this.cells = new Map(), this.objectPositions = new Map(), this.cellSize = e.cellSize ?? 10, !Number.isFinite(this.cellSize) || this.cellSize <= 0) throw RangeError("Spatial grid cell size must be positive and finite");
	}
	static zigZag(e) {
		return e >= 0 ? e * 2 : -e * 2 - 1;
	}
	static pair(t, n) {
		let r = e.zigZag(t), i = e.zigZag(n), a = r + i;
		return a * (a + 1) / 2 + i;
	}
	getCellKey(t, n) {
		let r = Math.floor(t / this.cellSize), i = Math.floor(n / this.cellSize);
		return e.pair(r, i);
	}
	add(e, t) {
		this.remove(e);
		let n = this.getCellKey(t.x, t.z);
		this.cells.has(n) || this.cells.set(n, new Set()), this.cells.get(n).add(e), this.objectPositions.set(e, t.clone());
	}
	remove(e) {
		let t = this.objectPositions.get(e);
		if (t) {
			let n = this.getCellKey(t.x, t.z), r = this.cells.get(n);
			r && (r.delete(e), r.size === 0 && this.cells.delete(n)), this.objectPositions.delete(e);
		}
	}
	update(e, t) {
		let n = this.objectPositions.get(e);
		if (!n) {
			this.add(e, t);
			return;
		}
		if (n.equals(t)) return;
		let r = this.getCellKey(n.x, n.z), i = this.getCellKey(t.x, t.z);
		if (r !== i) {
			let t = this.cells.get(r);
			t && (t.delete(e), t.size === 0 && this.cells.delete(r));
			let n = this.cells.get(i) ?? new Set();
			n.add(e), this.cells.set(i, n);
		}
		n.copy(t);
	}
	getNearby(t, n, r) {
		let i = r ?? [];
		if (r && (r.length = 0), Number.isNaN(n) || n < 0 || !Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.z)) return i;
		let a = Math.floor((t.x - n) / this.cellSize), o = Math.floor((t.x + n) / this.cellSize), s = Math.floor((t.z - n) / this.cellSize), c = Math.floor((t.z + n) / this.cellSize), l = n * n;
		if ((o - a + 1) * (c - s + 1) > Math.min(4096, Math.max(16, this.size * 4)) || Math.abs(a) > 2 ** 24 || Math.abs(o) > 2 ** 24 || Math.abs(s) > 2 ** 24 || Math.abs(c) > 2 ** 24) {
			for (let [e, r] of this.objectPositions) Math.hypot(t.x - r.x, t.y - r.y, t.z - r.z) <= n && i.push(e);
			return i;
		}
		for (let n = a; n <= o; n++) for (let r = s; r <= c; r++) {
			let a = e.pair(n, r), o = this.cells.get(a);
			if (o) for (let e of o) {
				let n = this.objectPositions.get(e);
				if (!n) continue;
				let r = t.x - n.x, a = t.y - n.y, o = t.z - n.z;
				r * r + a * a + o * o <= l && i.push(e);
			}
		}
		return i;
	}
	clear() {
		this.cells.clear(), this.objectPositions.clear();
	}
	get size() {
		return this.objectPositions.size;
	}
})();
function e$4(e, t) {
	let n = {}, r = t.agentRadius ?? e.agentRadius, i = t.agentWidth ?? e.agentWidth, a = t.agentDepth ?? e.agentDepth, o = t.clearance ?? e.clearance;
	return r !== void 0 && (n.agentRadius = r), i !== void 0 && (n.agentWidth = i), a !== void 0 && (n.agentDepth = a), o !== void 0 && (n.clearance = o), n;
}
function t$4(t, n, r, i = {}) {
	let a = e$4(n, i), o = t.findPath(n.position[0], n.position[2], r[0], r[2], {
		y: r[1],
		weighted: i.weighted ?? !1,
		...a
	});
	if (o.length === 0) return [];
	let s = i.simplify === !1 ? o : t.smoothPath(o, void 0, void 0, a);
	return i.includeStart ? s : s.slice(1);
}
var ue = (() => ({
	rain: 0,
	snow: 0,
	overcast: 0,
	storm: 0,
	wetness: 0,
	snowCover: 0,
	lightning: 0,
	windStrength: .2,
	windX: .848,
	windZ: .53,
	windOffsetX: 0,
	windOffsetZ: 0
}))();
var S$3 = (() => ({ ...ue }))();
function pe$1(e = S$3) {
	return .7 + 1.1 * e.windStrength;
}
var _e$1 = (() => 2)();
var ve$1 = (() => null)();
var be$1 = (() => ({ trample: () => {
	let e = Be$1.getOrCreateFor(_t$1), t = e.getPlayerEntityId();
	return t ? e.snapshot(t) : null;
} }))();
var xe$1 = (() => class {
	constructor(e = be$1) {
		this.sources = e, this.nextId = 1, this.tiles = new Map(), this.builds = new Set(), this.orderedTiles = [], this.orderDirty = !0, this.enabled = !0, this.sphere = new n$4.Sphere(), this.positions = new Float32Array(), this.weights = new Float32Array(), this.trampleWorld = new n$4.Vector3(0, -9999, 0), this.trampleStrength = 0, this.hasTrample = !1, this.lastCameraPosition = new n$4.Vector3(), this.lastFrustum = new n$4.Frustum();
	}
	suspend() {
		if (this.enabled) {
			this.enabled = !1, this.lastElapsedTime = void 0, this.releaseBuffers(), this.positions = new Float32Array(), this.weights = new Float32Array(), this.trampleWorld.set(0, -9999, 0), this.trampleStrength = 0, this.hasTrample = !1;
			for (let e of this.tiles.values()) this.hide(e);
		}
	}
	resume() {
		this.enabled = !0, this.lastElapsedTime = void 0;
	}
	isEnabled() {
		return this.enabled;
	}
	dispose() {
		this.suspend(), this.tiles.clear(), this.builds.clear(), this.orderedTiles = [], this.orderDirty = !0;
	}
	schedule(e) {
		return this.builds.add(e), () => {
			this.builds.delete(e);
		};
	}
	runBuilds(e) {
		let n = performance.now() + _e$1;
		do {
			let r, i = Infinity;
			for (let t of this.builds) {
				let n = t.center.distanceToSquared(e);
				n < i && (i = n, r = t);
			}
			if (!r) return;
			let a = !0;
			try {
				a = r.step(n);
			} catch (e) {
				i$9.error("Grass build failed", { error: e });
			}
			a && this.builds.delete(r);
		} while (this.builds.size > 0 && performance.now() < n);
	}
	hide(e) {
		this.apply(e, {
			visible: !1,
			instanceCount: 0,
			time: 0,
			windScale: pe$1(),
			trampleCenter: this.trampleWorld,
			trampleStrength: 0
		});
	}
	apply(e, n) {
		try {
			e.apply(n);
		} catch (n) {
			i$9.error("Grass tile update failed", {
				id: e.id,
				error: n
			});
		}
	}
	register(e) {
		this.tiles.size === 0 && (this.lastElapsedTime = void 0);
		let t = this.nextId++, n = {
			...e,
			id: t
		};
		return this.tiles.set(t, n), this.orderDirty = !0, this.enabled || this.hide(n), n;
	}
	update(e, t) {
		let n = this.tiles.get(e);
		n && Object.assign(n, t);
	}
	unregister(e) {
		this.tiles.delete(e) && (this.orderDirty = !0, this.tiles.size === 0 && (this.lastElapsedTime = void 0, this.orderedTiles = [], this.positions = new Float32Array(), this.weights = new Float32Array(), this.releaseBuffers()));
	}
	size() {
		return this.tiles.size;
	}
	tick(e) {
		if (!this.enabled || this.tiles.size === 0 || this.lastElapsedTime === e.elapsedTime && this.lastCameraPosition.equals(e.cameraPosition) && this.lastFrustum.planes.every((t, n) => t.equals(e.frustum.planes[n]))) return;
		this.lastElapsedTime = e.elapsedTime, this.lastCameraPosition.copy(e.cameraPosition), this.lastFrustum.copy(e.frustum), this.builds.size > 0 && this.runBuilds(e.cameraPosition), this.refreshTrample(e.delta);
		let t = pe$1(), n = e.elapsedTime / 4;
		this.ensureCapacity(this.tiles.size);
		let r = 0;
		this.orderDirty &&= (this.orderedTiles = [...this.tiles.values()], !1);
		let i = this.orderedTiles;
		for (let e of i) {
			let t = r * 3;
			this.positions[t] = e.center.x, this.positions[t + 1] = e.center.y, this.positions[t + 2] = e.center.z, r += 1;
		}
		this.computeWeights(i.length, e.cameraPosition);
		let a = 0;
		for (let r of i) {
			if (!this.enabled) break;
			if (!this.tiles.has(r.id)) {
				a += 1;
				continue;
			}
			let i = this.weights[a] ?? 0;
			a += 1;
			let o = Math.hypot(r.width, r.width, r.height) * .5, s = this.sphere.set(r.center, o), c = e.frustum.intersectsSphere(s);
			r.lod && (i = Se$1(r.center.distanceTo(e.cameraPosition), r.lod.near ?? 24, r.lod.far ?? 160, r.lod.strength ?? 4));
			let l = Math.max(0, Math.floor(r.maxInstances * i)), u = c && l > 0;
			this.apply(r, {
				visible: u,
				instanceCount: u ? l : 0,
				time: n,
				windScale: t,
				trampleCenter: this.trampleWorld,
				trampleStrength: this.trampleStrength
			});
		}
	}
	ensureCapacity(e) {
		if (this.positions.length < e * 3) {
			let t = Math.max(e, this.weights.length * 2, 8);
			this.positions = new Float32Array(t * 3), this.weights = new Float32Array(t);
		}
	}
	releaseBuffers() {
		let e = this.wasmBuffers;
		if (this.wasmBuffers = void 0, e) try {
			e.module.dealloc_f32(e.input, e.capacity * 3);
		} finally {
			e.module.dealloc_f32(e.output, e.capacity);
		}
	}
	computeWeights(e, t) {
		let n = ve$1;
		if (n) try {
			if (this.wasmBuffers?.module !== n || this.wasmBuffers.capacity < e) {
				this.releaseBuffers();
				let e = this.weights.length, t = n.alloc_f32(e * 3);
				try {
					this.wasmBuffers = {
						module: n,
						input: t,
						output: n.alloc_f32(e),
						capacity: e
					};
				} catch (r) {
					throw n.dealloc_f32(t, e * 3), r;
				}
			}
			let { input: r, output: i } = this.wasmBuffers;
			new Float32Array(n.memory.buffer, r, e * 3).set(this.positions.subarray(0, e * 3)), n.batch_sfe_weights(e, r, t.x, t.y, t.z, 24, 160, 4, i), this.weights.set(new Float32Array(n.memory.buffer, i, e));
			return;
		} catch {
			this.releaseBuffers();
		}
		else this.releaseBuffers();
		for (let n = 0; n < e; n += 1) {
			let e = n * 3, r = (this.positions[e] ?? 0) - t.x, i = (this.positions[e + 1] ?? 0) - t.y, a = (this.positions[e + 2] ?? 0) - t.z, o = Math.sqrt(r * r + i * i + a * a);
			this.weights[n] = Se$1(o, 24, 160, 4);
		}
	}
	refreshTrample(e) {
		let t = this.sources.trample(), n = 1 - Math.exp(-Math.max(0, e) * 6);
		t && (this.hasTrample || this.trampleWorld.set(t.position.x, t.position.y, t.position.z), this.hasTrample = !0, this.trampleWorld.x += (t.position.x - this.trampleWorld.x) * n, this.trampleWorld.y = t.position.y, this.trampleWorld.z += (t.position.z - this.trampleWorld.z) * n);
		let r = t?.isMoving && t?.isGrounded ? .85 : .35;
		this.trampleStrength += (r - this.trampleStrength) * n;
	}
})();
function Se$1(e, t, n, r) {
	return e <= t ? 1 : e >= n ? 0 : (1 - (e - t) / (n - t)) ** Math.max(1, r);
}
function we$1(e) {
	return new xe$1(e);
}
function w$3(e, t) {
	if (e === t) return !0;
	if (e.size !== t.size) return !1;
	for (let n of e) if (!t.has(n)) return !1;
	return !0;
}
function Ee$1(e, t) {
	if (e === t) return !0;
	if (e.length !== t.length) return !1;
	for (let n = 0; n < e.length; n++) if (e[n] !== t[n]) return !1;
	return !0;
}
function De$1() {
	let e = new Set();
	return create((t) => ({
		active: !1,
		version: 0,
		camera: null,
		visibleTileGroupIds: e,
		visibleWallGroupIds: e,
		visibleBlockIds: e,
		visibleObjectIds: e,
		clusterCounts: new Uint32Array(),
		setResult: ({ version: n, camera: r = null, tileIds: i, wallIds: a, blockIds: o, objectIds: s, clusterCounts: c }) => t((t) => {
			let l = o ?? e;
			return t.active && t.version === n && (t.camera === r || t.camera !== null && r !== null && t.camera.coordinateSystem === r.coordinateSystem && t.camera.reversedDepth === r.reversedDepth && t.camera.viewProjection.length === r.viewProjection.length && t.camera.position.length === r.position.length && t.camera.viewProjection.every((e, t) => e === r.viewProjection[t]) && t.camera.position.every((e, t) => e === r.position[t])) && w$3(t.visibleTileGroupIds, i) && w$3(t.visibleWallGroupIds, a) && w$3(t.visibleBlockIds, l) && w$3(t.visibleObjectIds, s) && Ee$1(t.clusterCounts, c) ? t : {
				active: !0,
				version: n,
				camera: r,
				visibleTileGroupIds: i,
				visibleWallGroupIds: a,
				visibleBlockIds: l,
				visibleObjectIds: s,
				clusterCounts: c
			};
		}),
		reset: () => t({
			active: !1,
			version: 0,
			camera: null,
			visibleTileGroupIds: e,
			visibleWallGroupIds: e,
			visibleBlockIds: e,
			visibleObjectIds: e,
			clusterCounts: new Uint32Array()
		})
	}));
}
function We() {
	return {
		version: 0,
		ids: [],
		kinds: new Uint8Array(),
		subKinds: new Uint8Array(),
		centerX: new Float32Array(),
		centerY: new Float32Array(),
		centerZ: new Float32Array(),
		radius: new Float32Array(),
		cellX: new Int16Array(),
		cellZ: new Int16Array(),
		memberCount: new Uint16Array()
	};
}
function D$4() {
	return {
		version: 0,
		args: new Uint32Array(48),
		dirtyRanges: []
	};
}
function Tt() {
	return {
		version: 0,
		count: 0,
		spatial: new Float32Array(),
		meta: new Int32Array(),
		spatialDirty: [],
		metaDirty: []
	};
}
function O$7() {
	return {
		backend: "none",
		uploadedVersion: 0,
		spatialBuffer: null,
		metaBuffer: null,
		indirectArgsBuffer: null,
		spatialBytes: 0,
		metaBytes: 0,
		indirectArgsBytes: 0
	};
}
function k$3(e) {
	e?.destroy && e.destroy();
}
function Nt$1(e) {
	k$3(e.spatialBuffer), k$3(e.metaBuffer), k$3(e.indirectArgsBuffer);
}
function Lt$1() {
	let e = We(), t = Tt(), n = D$4();
	return create((r) => {
		let i = !1, a = () => {
			if (i) throw Error("Building GPU upload resource updates cannot be reentrant.");
		};
		return {
			snapshot: e,
			gpuMirror: t,
			uploadResources: O$7(),
			drawMirror: n,
			setSnapshot: (e) => r({ snapshot: e }),
			setGpuMirror: (e) => r({ gpuMirror: e }),
			setUploadResources: (e) => r((t) => {
				a(), i = !0;
				try {
					return { uploadResources: typeof e == "function" ? e(t.uploadResources) : e };
				} finally {
					i = !1;
				}
			}),
			releaseUploadResources: () => {
				a();
				let e = O$7();
				try {
					r((t) => (e = t.uploadResources, { uploadResources: O$7() }));
				} finally {
					Nt$1(e);
				}
			},
			setDrawMirror: (e) => r({ drawMirror: e }),
			reset: () => {
				a();
				let i = O$7();
				try {
					r((r) => (i = r.uploadResources, {
						snapshot: e,
						gpuMirror: t,
						uploadResources: O$7(),
						drawMirror: n
					}));
				} finally {
					Nt$1(i);
				}
			}
		};
	});
}
function j$4(e, t) {
	if (e === t) return !0;
	if (e.size !== t.size) return !1;
	for (let n of e) if (!t.has(n)) return !1;
	return !0;
}
function Bt() {
	let e = new Set();
	return create((t) => ({
		initialized: !1,
		visibleTileGroupIds: e,
		visibleWallGroupIds: e,
		visibleBlockIds: e,
		visibleObjectIds: e,
		setVisible: ({ tileIds: n, wallIds: r, blockIds: i, objectIds: a }) => t((t) => {
			let o = !j$4(t.visibleTileGroupIds, n), s = !j$4(t.visibleWallGroupIds, r), c = i ?? e, l = !j$4(t.visibleBlockIds, c), u = !j$4(t.visibleObjectIds, a);
			return !o && !s && !l && !u && t.initialized ? t : {
				initialized: !0,
				visibleTileGroupIds: o ? n : t.visibleTileGroupIds,
				visibleWallGroupIds: s ? r : t.visibleWallGroupIds,
				visibleBlockIds: l ? c : t.visibleBlockIds,
				visibleObjectIds: u ? a : t.visibleObjectIds
			};
		}),
		reset: () => t({
			initialized: !1,
			visibleTileGroupIds: e,
			visibleWallGroupIds: e,
			visibleBlockIds: e,
			visibleObjectIds: e
		})
	}));
}
function Ut(e = !0, t) {
	let n = e, r = -Infinity, i = 0, a = 0, o;
	return create((e, s) => ({
		entries: new Map(),
		current: null,
		register: (t) => {
			let n = {
				...t,
				position: t.position.clone()
			}, i = new Map(s().entries);
			i.set(t.id, n), r = -Infinity;
			let a = s().current;
			return e({
				entries: i,
				...a?.id === t.id ? { current: {
					...a,
					label: t.label,
					key: t.key
				} } : {}
			}), () => {
				s().entries.get(t.id) === n && s().unregister(t.id);
			};
		},
		unregister: (t) => {
			let n = s().entries;
			if (!n.has(t)) return;
			let i = new Map(n);
			i.delete(t), r = -Infinity, e({
				entries: i,
				...s().current?.id === t ? { current: null } : {}
			});
		},
		updatePosition: (e, t) => {
			let n = s().entries.get(e);
			n && n.position.copy(t);
		},
		getAll: () => Array.from(s().entries.values()),
		setCurrent: (t) => {
			(!n || t && !s().entries.has(t.id)) && (t = null);
			let r = s().current;
			r !== t && (r && t && r.id === t.id && r.label === t.label && r.key === t.key && Math.round(r.distance * 10) === Math.round(t.distance * 10) || e({ current: t }));
		},
		activateCurrent: () => {
			if (!n) return !1;
			let e = s().current;
			if (!e) return !1;
			let r = s().entries.get(e.id);
			if (!r) return !1;
			let i = o ? (r.getPosition?.() ?? r.position).distanceTo(o) : e.distance;
			return !Number.isFinite(i) || i > r.range || r.range < 0 ? (s().setCurrent(null), !1) : (r.onActivate(), t?.(r), !0);
		},
		track: (e, t, c = 80) => {
			if (!n || !Number.isFinite(t) || ((o ??= new n$4.Vector3()).copy(e), t >= r && t - r < Math.max(.001, c))) return;
			r = t, i++;
			let l, u = Infinity;
			for (let t of s().entries.values()) {
				a++;
				let n = (t.getPosition?.() ?? t.position).distanceToSquared(e);
				Number.isFinite(n) && t.range >= 0 && n <= t.range * t.range && n < u && (l = t, u = n);
			}
			s().setCurrent(l ? {
				id: l.id,
				label: l.label,
				key: l.key,
				distance: Math.sqrt(u)
			} : null);
		},
		suspend: () => {
			n = !1, r = -Infinity, o = void 0, s().current && e({ current: null });
		},
		resume: () => {
			n || (n = !0, r = -Infinity);
		},
		getStats: () => ({
			active: n,
			scans: i,
			visited: a
		})
	}));
}
var { useStore: Wt, useStoreApi: Gt } = (() => a$5("useInteractablesStore", () => Ut(), () => r()?.interactablesStore))();
function M$5(e) {
	let t = 2166136261;
	for (let n = 0; n < e.length; n++) t = Math.imul(t ^ e.charCodeAt(n), 16777619);
	return t >>> 0;
}
function N$5(e) {
	let t = e + 1831565813 >>> 0;
	return t = Math.imul(t ^ t >>> 15, t | 1), t ^= t + Math.imul(t ^ t >>> 7, t | 61), ((t ^ t >>> 14) >>> 0) / 4294967296;
}
function Kt(e) {
	return N$5(M$5(e));
}
function P$6(e, t, n = 0) {
	return N$5(M$5(e) ^ Math.imul(t + 1, 2654435761) ^ Math.imul(n + 1, 2246822507));
}
function qt(e, t) {
	let n = e.home ?? e.position, r = M$5(e.instanceId) ^ Math.round(e.timestamp * 1e3), i = N$5(r) * Math.PI * 2, a = Math.max(.5, t) * (.35 + N$5(r ^ 2654435769) * .65);
	return [
		n[0] + Math.cos(i) * a,
		n[1],
		n[2] + Math.sin(i) * a
	];
}
var Jt = (() => 32)();
var F$3 = (() => new Map())();
function I$3(e) {
	return F$3.set(e.id, e), () => {
		F$3.delete(e.id);
	};
}
function Yt(e) {
	return F$3.get(e);
}
function Xt(e) {
	F$3.delete(e);
}
function nn(e, t = !1) {
	return e.perceived.find((n) => e.entered?.includes(n.instanceId) && (!t || n.actor));
}
function rn(e, t) {
	switch (e.type) {
		case "always": return !0;
		case "navigationIdle": return t.navigationState !== "moving";
		case "perceivedAny": return t.perceived.length > 0;
		case "perceivedEntered": return nn(t, e.actorsOnly) !== void 0;
		case "memoryEquals": return t.memory?.[e.key] === e.value;
	}
}
function an(e, t) {
	switch (e.type) {
		case "point": return e.value;
		case "self": return t.position;
		case "nearestPerceived": return t.perceived[0]?.position;
		case "entered": return nn(t, e.actorsOnly)?.position;
	}
}
function on(e, t) {
	if (e.action.type === "wander") return {
		type: "moveTo",
		target: qt(t, e.action.radius ?? 4),
		...e.action.speed === void 0 ? {} : { speed: e.action.speed }
	};
	if (e.action.type === "lookAtTarget") {
		let n = an(e.action.target, t);
		return n ? {
			type: "lookAt",
			target: n
		} : void 0;
	}
	if (e.action.type !== "moveToTarget") return e.action;
	let n = an(e.action.target, t);
	if (n) return {
		type: "moveTo",
		target: n,
		...e.action.speed === void 0 ? {} : { speed: e.action.speed },
		...e.action.animationId ? { animationId: e.action.animationId } : {}
	};
}
function sn(e, t, n = "next") {
	return e.find((e) => e.source === t && e.branch === n) ?? e.find((e) => e.source === t && e.branch === void 0);
}
function cn(e, t) {
	let n = new Map(e.nodes.map((e) => [e.id, e])), r = [], i = e.nodes.find((e) => e.type === "start") ?? e.nodes[0], a = 0;
	for (; i && a < Jt;) {
		if (a += 1, i.type === "condition") {
			let r = rn(i.condition, t) ? "true" : "false";
			i = n.get(sn(e.edges, i.id, r)?.target ?? "");
			continue;
		}
		if (i.type === "action") {
			let e = on(i, t);
			e && r.push(e);
		}
		i = n.get(sn(e.edges, i.id)?.target ?? "");
	}
	return r;
}
var V$2 = (() => ((e) => typeof e == "object" && !!e && !Array.isArray(e)))();
var H$3 = (() => ((e) => typeof e == "number" && Number.isFinite(e)))();
var U$3 = (() => ((e) => H$3(e) && e >= 0))();
var ln = (() => ((e) => Array.isArray(e) && e.length === 3 && e.every(H$3)))();
var W$3 = (() => ((e, t) => e === void 0 || t(e)))();
var G$2 = (() => ((e) => typeof e == "string"))();
var un = (() => ((e) => typeof e == "boolean"))();
function dn(e, t = 0) {
	return t > 32 ? !1 : e === null || G$2(e) || un(e) || H$3(e) ? !0 : Array.isArray(e) ? e.every((e) => dn(e, t + 1)) : V$2(e) && Object.values(e).every((e) => dn(e, t + 1));
}
function fn(e) {
	if (!V$2(e) || !W$3(e.animationId, G$2) || !W$3(e.speed, U$3) || !W$3(e.loop, un)) return !1;
	switch (e.type) {
		case "idle": return !0;
		case "moveTo":
		case "lookAt": return ln(e.target);
		case "patrol": return Array.isArray(e.waypoints) && e.waypoints.every(ln);
		case "wander": return W$3(e.radius, U$3) && W$3(e.waitSeconds, U$3);
		case "playAnimation": return G$2(e.animationId);
		case "speak": return G$2(e.text) && W$3(e.duration, U$3);
		case "interact": return G$2(e.targetId);
		case "remember": return G$2(e.key) && dn(e.value);
		default: return !1;
	}
}
function pn$1(e) {
	return V$2(e) && W$3(e.reason, G$2) && W$3(e.ttlMs, U$3) && W$3(e.actions, (e) => Array.isArray(e) && e.every(fn));
}
var mn = (() => ({
	endpoint: "",
	timeoutMs: 3e3,
	minRequestIntervalMs: 700,
	headers: {},
	fallbackToScriptedBehavior: !0
}))();
var hn = (() => 1e3)();
var gn$1 = (() => 6e4)();
function _n(e, t) {
	let n = e.behavior;
	if (n && n.mode !== "idle" && t.navigationState !== "moving") {
		if (n.mode === "patrol" && n.waypoints?.length) return {
			source: "reinforcement",
			reason: "fallback patrol",
			actions: [{
				type: "patrol",
				waypoints: n.waypoints,
				speed: n.speed,
				loop: n.loop ?? !0,
				...n.moveAnimation ? { animationId: n.moveAnimation } : {}
			}]
		};
		if (n.mode === "wander") return {
			source: "reinforcement",
			reason: "fallback wander",
			actions: [{
				type: "moveTo",
				target: qt(t, n.wanderRadius ?? 4),
				speed: n.speed,
				...n.moveAnimation ? { animationId: n.moveAnimation } : {}
			}]
		};
	}
}
function vn(e = {}) {
	let t = new Map(), n = e.now ?? (() => performance.now()), r = {
		...mn,
		headers: {}
	}, i = e.active ?? !0, a = 0, o = 0, s = 0, c = 0, l = 0, u = 0, d = () => {
		l++, u = n() + Math.min(gn$1, hn * 2 ** (l - 1));
	}, f = () => ({
		...r,
		headers: { ...r.headers }
	}), p = (e) => {
		let t = e.controller;
		delete e.controller, e.timer !== void 0 && clearTimeout(e.timer), delete e.timer, delete e.queued, t?.abort();
	}, m = (e) => {
		if (e !== void 0) {
			let n = t.get(e);
			t.delete(e), n && p(n);
		} else {
			let e = [...t.values()];
			t.clear(), e.forEach(p);
		}
	}, h = (e) => {
		let t = {
			...r,
			...e,
			headers: {
				...r.headers,
				...e.headers
			}
		};
		if (t.endpoint = typeof t.endpoint == "string" ? t.endpoint.trim() : "", !Number.isFinite(t.timeoutMs) || t.timeoutMs <= 0 || !Number.isFinite(t.minRequestIntervalMs) || t.minRequestIntervalMs < 0) throw TypeError("Invalid NPC policy endpoint or request timing");
		return m(), r = t, l = 0, u = 0, f();
	};
	e.config && h(e.config);
	let g = (t) => e.isCurrent?.(t) ?? !0;
	async function _(r, m) {
		let h = new AbortController();
		m.controller = h;
		let _ = f(), ee = n(), v = () => i && t.get(r.instance.id) === m && m.controller === h && !h.signal.aborted && g(r);
		m.timer = setTimeout(() => {
			m.controller === h && (c++, p(m));
		}, _.timeoutMs), a++;
		try {
			let { instance: t, observation: i } = r, a = t.brain?.policyId ?? t.brain?.providerId, c = await (e.fetch ?? globalThis.fetch)(_.endpoint, {
				method: "POST",
				signal: h.signal,
				headers: {
					"Content-Type": "application/json",
					...a ? { "X-Policy-Provider": a } : {},
					..._.apiKey ? { Authorization: `Bearer ${_.apiKey}` } : {},
					..._.headers
				},
				body: JSON.stringify({
					...a ? { provider: a } : {},
					instance: {
						id: t.id,
						templateId: t.templateId,
						name: t.name,
						brainMode: t.brain?.mode ?? "none",
						behaviorMode: t.behavior?.mode ?? "idle"
					},
					observation: i
				})
			});
			if (!c.ok) {
				d(), v() || o++;
				return;
			}
			if (l = 0, u = 0, !v()) {
				o++;
				return;
			}
			let f = await c.json();
			if (!v()) {
				o++;
				return;
			}
			if (!pn$1(f)) {
				s++;
				return;
			}
			let p = ee + Math.min(f.ttlMs ?? _.timeoutMs, _.timeoutMs);
			if (n() >= p) {
				o++;
				return;
			}
			f.actions?.length && (m.queued = {
				expiresAt: p,
				decision: {
					source: "reinforcement",
					reason: f.reason ?? `policy@${i.timestamp.toFixed(2)}`,
					actions: f.actions
				}
			});
		} catch {
			h.signal.aborted || d();
		} finally {
			m.controller === h && (m.timer !== void 0 && clearTimeout(m.timer), delete m.timer, delete m.controller);
		}
	}
	return {
		adapter: (e) => {
			if (!i || !g(e)) return;
			let { instance: a, observation: s } = e, c = t.get(a.id);
			c && (c.brain !== a.brain || c.templateId !== a.templateId) && (m(a.id), c = void 0), c || (c = {
				brain: a.brain,
				templateId: a.templateId,
				lastRequestAtMs: -Infinity
			}, t.set(a.id, c));
			let l = n();
			if (c.queued) {
				let e = c.queued;
				if (delete c.queued, l < e.expiresAt) return e.decision;
				o++;
			}
			return r.endpoint && !c.controller && l >= u && l - c.lastRequestAtMs >= r.minRequestIntervalMs && (c.lastRequestAtMs = l, _(e, c)), r.fallbackToScriptedBehavior ? _n(a, s) : void 0;
		},
		configure: h,
		getConfig: f,
		release: m,
		suspend() {
			i = !1, m();
		},
		resume() {
			i = !0;
		},
		dispose() {
			i = !1, m();
		},
		getStats() {
			let e = 0, n = 0;
			for (let r of t.values()) e += Number(!!r.controller), n += Number(!!r.queued);
			return {
				active: i,
				instances: t.size,
				pending: e,
				queued: n,
				requests: a,
				discardedResponses: o,
				invalidResponses: s,
				timedOutRequests: c,
				failures: l
			};
		}
	};
}
function yn(e, t) {
	let n = [
		"default",
		"openai",
		"huggingface"
	].map((n) => e.register("reinforcement", n, t.adapter));
	return () => n.forEach((e) => e());
}
var bn = (() => vn())();
function Cn(e, t) {
	return `${e}:${t}`;
}
function wn(e, t) {
	let n = e[0] - t[0], r = e[1] - t[1], i = e[2] - t[2];
	return n * n + r * r + i * i;
}
function Tn() {
	let e = new Map(), t = !0;
	return {
		get isActive() {
			return t;
		},
		register(t, n, r) {
			let i = Cn(t, n), a = { adapter: r };
			return e.set(i, a), () => {
				e.get(i) === a && e.delete(i);
			};
		},
		resolve(n) {
			if (t && n) for (let t of [
				n.policyId,
				n.providerId,
				"default"
			]) {
				let r = t ? e.get(Cn(n.mode, t)) : void 0;
				if (r) return r.adapter;
			}
		},
		suspend() {
			t = !1;
		},
		resume() {
			t = !0;
		},
		dispose() {
			t = !1, e.clear();
		}
	};
}
var K$4;
function En() {
	return K$4 || (K$4 = Tn(), yn(K$4, bn)), K$4;
}
function kn(e, t, n, r = t.values()) {
	let i = e.perception, a = i?.enabled ? i.sightRadius : 0, o = a * a, s = [];
	if (a > 0) for (let t of r) {
		if (t.id === e.id) continue;
		let n = wn(e.position, t.position);
		if (n > o) continue;
		s.push({
			instanceId: t.id,
			name: t.name,
			position: t.position,
			distance: Math.sqrt(n),
			brainMode: t.brain?.mode ?? "none"
		});
	}
	return s.sort((e, t) => e.distance - t.distance), {
		instanceId: e.id,
		templateId: e.templateId,
		timestamp: n,
		position: e.position,
		rotation: e.rotation,
		currentAnimation: e.currentAnimation ?? e.behavior?.idleAnimation ?? "idle",
		navigationState: e.navigation?.state ?? "none",
		behaviorMode: e.behavior?.mode ?? "idle",
		brainMode: e.brain?.mode ?? "none",
		perceptionEnabled: i?.enabled ?? !1,
		perceived: s,
		...e.brain?.memory ? { memory: e.brain.memory } : {}
	};
}
function An(e, t, n) {
	let r = e.brain?.blueprintId, i = r ? n ? n.get(r) : Yt(r) : void 0;
	if (i) {
		let e = cn(i, t);
		if (e.length > 0) return {
			source: "blueprint",
			reason: i.name,
			actions: e
		};
	}
	let a = e.behavior;
	if (a && a.mode !== "idle" && t.navigationState !== "moving") {
		if (a.mode === "patrol" && a.waypoints && a.waypoints.length > 0) return {
			source: "scripted",
			reason: "patrol behavior",
			actions: [{
				type: "patrol",
				waypoints: a.waypoints,
				speed: a.speed,
				...a.loop === void 0 ? {} : { loop: a.loop },
				...a.moveAnimation ? { animationId: a.moveAnimation } : {}
			}]
		};
		if (a.mode === "wander") return {
			source: "scripted",
			reason: "wander behavior",
			actions: [{
				type: "moveTo",
				target: qt(t, a.wanderRadius ?? 4),
				speed: a.speed,
				...a.moveAnimation ? { animationId: a.moveAnimation } : {}
			}]
		};
	}
}
function jn(e, t, n, r = En()) {
	let i = e.brain?.mode ?? "none";
	if (i === "none" || !r.isActive) return;
	let a = r.resolve(e.brain);
	if (a) return a({
		instance: e,
		observation: t
	});
	if (i === "scripted") return An(e, t, n);
}
var Mn = (() => class {
	constructor() {
		this.grid = new e$5({ cellSize: 16 }), this.instances = new Map(), this.order = new Map(), this.position = new Vector3(), this.nearby = [];
	}
	refresh(e) {
		for (let t of this.order.keys()) e.has(t) || this.grid.remove(t);
		this.order.clear(), this.instances = e;
		let t = 0;
		for (let n of e.values()) this.order.set(n.id, t++), this.grid.update(n.id, this.position.set(...n.position));
	}
	observe(e, t) {
		let n = e.perception;
		if (!n?.enabled || n.sightRadius <= 0) return kn(e, this.instances, t);
		let r = this.grid.getNearby(this.position.set(...e.position), n.sightRadius, this.nearby);
		return r.sort((e, t) => this.order.get(e) - this.order.get(t)), kn(e, this.instances, t, r.map((e) => this.instances.get(e)));
	}
})();
var Nn = (() => 3)();
function Pn(e, t, n) {
	if (e.isWalkable(t[0], t[2], n)) return t;
	let [r, i] = e.worldToGrid(t[0], t[2]), a, o = Infinity;
	for (let s = 1; s <= Nn && !a; s++) for (let c = -s; c <= s; c++) for (let l = -s; l <= s; l++) {
		if (Math.max(Math.abs(l), Math.abs(c)) !== s) continue;
		let [u, , d] = e.gridToWorld(r + l, i + c, t[1]), f = (u - t[0]) ** 2 + (d - t[2]) ** 2;
		f < o && e.isWalkable(u, d, n) && (a = [
			u,
			t[1],
			d
		], o = f);
	}
	return a;
}
function Fn(e, t, n, r) {
	if (!e?.isReady) return [[...r]];
	let i = t.volume ? { agentRadius: t.volume.radius * Math.max(t.scale[0], t.scale[2]) } : {}, a = Pn(e, n, i), o = Pn(e, r, i), s = a && o ? t$4(e, {
		id: t.id,
		position: [...a],
		...i
	}, o, { includeStart: !0 }) : [], c = s.slice(1).map(([e, t, n]) => [
		e,
		t,
		n
	]), l = c[c.length - 1] ?? s[0];
	return a && o && l && (Math.hypot(l[0] - o[0], l[2] - o[2]) > 1e-6 && c.push([...o]), a !== n && c.unshift([...a])), c;
}
var In = (() => 3)();
var Ln = (() => 3)();
var Rn = (() => Math.PI / .3)();
var zn = (() => .35)();
var Bn = (() => .55)();
var Vn = (() => 1)();
var Hn = (() => 2)();
function Un(e, t) {
	return Math.atan2(Math.sin(t - e), Math.cos(t - e));
}
var Wn = (() => new Set(["speak", "lookAt"]))();
function Gn(e, t) {
	let n = [];
	for (let e of t) {
		let t = e.decision?.actions.filter((e) => !Wn.has(e.type));
		t?.length && n.push({
			...e,
			decision: {
				...e.decision,
				actions: t
			}
		});
	}
	if (!n.length) return;
	let r = e.getState();
	if (r.applyNPCDecisions) {
		r.applyNPCDecisions(n);
		return;
	}
	for (let { instanceId: e, decision: t } of n) r.executeInstanceActions(e, t.actions);
}
var Kn = (() => new WeakMap())();
var Jn = (() => class {
	get poseRevision() {
		return this.movedPoses;
	}
	constructor(e, t, n = {}) {
		if (this.store = e, this.loop = t, this.options = n, this.poses = new Map(), this.routes = new Map(), this.bodies = new Map(), this.dirty = !0, this.owners = 0, this.active = !1, this.euler = new Euler(), this.rotation = new Quaternion(), this.translation = {
			x: 0,
			y: 0,
			z: 0
		}, this.perception = new Mn(), this.views = new Map(), this.records = new Map(), this.recordListeners = new Set(), this.speech = new Map(), this.speechChanges = 0, this.gestures = new Map(), this.gestureChanges = 0, this.now = 0, this.actors = new Map(), this.movedPoses = 0, Kn.has(e)) throw Error("NPC store already has a simulation owner");
		Kn.set(e, this), this.navigation = n.navigation;
	}
	acquire() {
		++this.owners === 1 && this.resume();
		let e = !1;
		return () => {
			e || (e = !0, --this.owners === 0 && this.suspend());
		};
	}
	resume() {
		this.active || (this.active = !0, this.dirty = !0, this.unsubscribe = this.store.subscribe(() => {
			this.dirty = !0, this.syncClock();
		}), this.syncClock());
	}
	suspend() {
		this.active = !1, this.unsubscribe?.(), this.unsubscribe = void 0, this.releaseSystem?.(), this.releaseSystem = void 0, this.releaseClock?.(), this.releaseClock = void 0;
	}
	syncClock() {
		if (this.active && this.store.getState().instances.size > 0) {
			if (this.releaseSystem) return;
			this.releaseSystem = this.loop.clock.addSystem({
				id: "npc-simulation",
				phase: "simulation",
				priority: -10,
				update: (e) => this.update(e)
			}), this.releaseClock = this.loop.acquire();
		} else this.releaseSystem?.(), this.releaseSystem = void 0, this.releaseClock?.(), this.releaseClock = void 0, this.store.getState().instances.size || (this.poses.clear(), this.views.clear(), this.records.clear(), this.speech.clear(), this.gestures.clear(), this.perception.refresh(new Map()));
	}
	reconcile() {
		if (!this.dirty) return;
		this.dirty = !1;
		let e = this.store.getState().instances;
		for (let t of this.poses.keys()) e.has(t) || (this.poses.delete(t), this.routes.delete(t), this.views.delete(t), this.records.delete(t), this.gestures.delete(t), this.speech.delete(t) && this.speechChanges++);
		for (let t of e.values()) {
			let e = this.poses.get(t.id);
			e || (e = {
				position: [...t.position],
				rotation: [...t.rotation],
				sourcePosition: t.position,
				sourceRotation: t.rotation,
				home: [...t.position],
				nextDecision: -1,
				moved: !0,
				revision: 0,
				heading: t.rotation[1],
				attentionUntil: -Infinity,
				nextGesture: -1,
				gestures: 0
			}, this.poses.set(t.id, e)), e.sourcePosition !== t.position && (e.position = [...t.position], e.home = [...t.position], e.sourcePosition = t.position, e.nextDecision = -1, e.moved = !0, this.routes.delete(t.id)), e.sourceRotation !== t.rotation && (e.rotation = [...t.rotation], e.heading = t.rotation[1], e.sourceRotation = t.rotation, e.moved = !0);
		}
	}
	livePose(e) {
		return this.active || (this.dirty = !0), this.reconcile(), this.poses.get(e);
	}
	getPose(e) {
		return this.livePose(e);
	}
	getPoseRevision(e) {
		return this.poses.get(e)?.revision ?? 0;
	}
	snapshotInstances() {
		return this.active || (this.dirty = !0), this.reconcile(), new Map(Array.from(this.store.getState().instances, ([e, t]) => {
			let n = this.poses.get(e);
			return [e, n ? {
				...t,
				position: [...n.position],
				rotation: [...n.rotation]
			} : t];
		}));
	}
	setNavigation(e) {
		this.navigation = e, this.routes.clear();
	}
	nextEventAt() {
		let e = Infinity;
		for (let t of this.store.getState().instances.values()) {
			let n = this.poses.get(t.id);
			(t.brain?.mode ?? "none") !== "none" && (e = Math.min(e, n && n.nextDecision >= 0 ? n.nextDecision : this.now)), n && (t.behavior?.gestures?.clips.length && n.nextGesture >= 0 && (e = Math.min(e, n.nextGesture)), n.attentionUntil > this.now && (e = Math.min(e, n.attentionUntil)));
		}
		for (let t of this.speech.values()) e = Math.min(e, t.until);
		return Number.isFinite(e) ? e : void 0;
	}
	setActor(e, t, n) {
		let r = this.actors.get(e);
		r && r.name === t && r.position[0] === n[0] && r.position[1] === n[1] && r.position[2] === n[2] || this.actors.set(e, {
			id: e,
			templateId: "actor",
			name: t,
			position: [
				n[0],
				n[1],
				n[2]
			],
			rotation: [
				0,
				0,
				0
			],
			scale: [
				1,
				1,
				1
			]
		});
	}
	removeActor(e) {
		this.actors.delete(e);
	}
	getRecord(e) {
		return this.records.get(e);
	}
	speak(e, t, n = In) {
		this.speech.set(e, {
			text: t,
			until: this.now + Math.max(0, n)
		}), this.speechChanges++;
	}
	getSpeech(e) {
		return this.speech.get(e);
	}
	get speechRevision() {
		return this.speechChanges;
	}
	gesture(e, t, n = !1) {
		this.gestures.set(e, {
			clip: t,
			at: this.now,
			greeting: n
		}), this.gestureChanges++;
	}
	getGesture(e) {
		return this.gestures.get(e);
	}
	get gestureRevision() {
		return this.gestureChanges;
	}
	greet(e, t) {
		let n = this.livePose(e), r = this.store.getState().instances.get(e)?.behavior;
		if (n) {
			if (t && r?.faceOnInteract !== !1) {
				n.attentionUntil = Math.max(this.now + Ln, this.speech.get(e)?.until ?? -Infinity);
				let r = t[0] - n.position[0], i = t[2] - n.position[2];
				Math.hypot(r, i) > 1e-9 && (n.heading = Math.atan2(r, i));
			}
			r?.greetAnimation && this.gesture(e, r.greetAnimation, !0);
		}
	}
	isAttending(e) {
		return (this.poses.get(e)?.attentionUntil ?? -Infinity) > this.now;
	}
	subscribeRecords(e) {
		return this.recordListeners.add(e), () => {
			this.recordListeners.delete(e);
		};
	}
	perceptionView() {
		let e = new Map();
		for (let t of this.store.getState().instances.values()) {
			let n = this.poses.get(t.id);
			if (!n) {
				e.set(t.id, t);
				continue;
			}
			let r = this.views.get(t.id);
			(!r || r.source !== t || r.revision !== n.revision) && (r = {
				source: t,
				revision: n.revision,
				view: {
					...t,
					position: [...n.position],
					rotation: [...n.rotation]
				}
			}, this.views.set(t.id, r)), e.set(t.id, r.view);
		}
		for (let t of this.actors.values()) e.has(t.id) || e.set(t.id, t);
		return e;
	}
	bindBody(e, t) {
		let n = this.bodies.get(e);
		n || (n = new Set(), this.bodies.set(e, n)), n.add(t);
		let r = this.getPose(e);
		return r && t.isValid() && (t.setTranslation(this.writeTranslation(r), !0), t.setRotation(this.writeRotation(r), !0)), () => {
			n.delete(t), !n.size && this.bodies.get(e) === n && this.bodies.delete(e);
		};
	}
	writeTranslation(e) {
		let [t, n, r] = e.position;
		return this.translation.x = t, this.translation.y = n, this.translation.z = r, this.translation;
	}
	writeRotation(e) {
		let [t, n, r] = e.rotation;
		return this.rotation.setFromEuler(this.euler.set(t, n, r));
	}
	update(e) {
		if (!this.active) return;
		this.now = e.elapsedSeconds;
		for (let [e, t] of this.speech) t.until <= this.now && (this.speech.delete(e), this.speechChanges++);
		this.reconcile();
		let t = this.store.getState().instances;
		for (let n of t.values()) {
			let t = this.poses.get(n.id), r = t.attentionUntil > this.now;
			r || this.move(n, t, e.deltaSeconds);
			let i = this.store.getState().instances.get(n.id) ?? n, a = !r && i.navigation?.state !== "moving";
			this.turn(i, t, e.deltaSeconds, r, a), a && this.idleGesture(i, t);
			let o = this.bodies.get(n.id);
			if (o) {
				for (let e of o) if (e.isValid()) {
					if (e.isKinematic()) {
						if (!t.moved) continue;
						e.setNextKinematicTranslation(this.writeTranslation(t)), e.setNextKinematicRotation(this.writeRotation(t));
					} else e.setTranslation(this.writeTranslation(t), !0), e.setRotation(this.writeRotation(t), !0);
				}
			}
			t.moved && (this.movedPoses++, t.revision++), t.moved = !1;
		}
		let n, r = [];
		for (let t of this.store.getState().instances.values()) {
			let i = this.poses.get(t.id);
			if (!i || (t.brain?.mode ?? "none") === "none") continue;
			let a = Math.max(.5, t.behavior?.waitSeconds ?? 1);
			if (i.nextDecision < 0 && (i.nextDecision = e.elapsedSeconds + a * Kt(t.id)), e.elapsedSeconds + 1e-9 < i.nextDecision) continue;
			i.nextDecision = e.elapsedSeconds + a, n || (n = this.perceptionView(), this.perception.refresh(n));
			let o = this.perception.observe(n.get(t.id), e.elapsedSeconds);
			o.home = t.behavior?.home ?? i.home;
			let s = this.records.get(t.id)?.observation.perceived;
			o.entered = [];
			for (let e of o.perceived) this.actors.has(e.instanceId) && (e.actor = !0), s?.some((t) => t.instanceId === e.instanceId) || o.entered.push(e.instanceId);
			r.push({
				instanceId: t.id,
				observation: o
			});
		}
		if (n) {
			for (let e of r) {
				let t = n.get(e.instanceId), r = this.store.getState().instances.get(e.instanceId);
				if (!r || r.brain !== t.brain || r.templateId !== t.templateId) continue;
				let i = jn(t, e.observation, this.options.scoped ? this.store.getState().brainBlueprints : void 0, this.options.adapters);
				if (!this.active) return;
				this.store.getState().instances.get(e.instanceId) === r && i?.actions.length && (e.decision = i);
			}
			for (let e of r) {
				this.records.set(e.instanceId, e);
				for (let t of e.decision?.actions ?? []) t.type === "speak" ? this.speak(e.instanceId, t.text, t.duration) : t.type === "lookAt" && this.face(e.instanceId, t.target);
			}
			Gn(this.store, r);
			for (let e of this.recordListeners) e();
		}
	}
	face(e, t) {
		let n = this.poses.get(e);
		if (!n) return;
		let r = t[0] - n.position[0], i = t[2] - n.position[2];
		Math.hypot(r, i) <= 1e-9 || (n.heading = Math.atan2(r, i), this.store.getState().instances.get(e)?.behavior?.turnSpeed === void 0 && (n.rotation[1] = n.heading, n.moved = !0));
	}
	turn(e, t, n, r, i) {
		let a = e.behavior, o = t.heading;
		if (i && a?.glance) {
			let t = Math.sin(this.now * zn + Kt(e.id) * Math.PI * 2);
			o += t > Bn ? a.glance : t < -.55 ? -a.glance : 0;
		}
		let s = Un(t.rotation[1], o);
		if (Math.abs(s) < 1e-6) return;
		t.rotation[1] = Un(0, t.rotation[1] + Math.sign(s) * Math.min(Math.abs(s), (a?.turnSpeed === void 0 ? Infinity : r ? Math.max(a.turnSpeed, Rn) : a.turnSpeed) * n)), t.moved = !0;
	}
	idleGesture(e, t) {
		let n = e.behavior?.gestures;
		if (!n?.clips.length) return;
		let r = Math.max(1, n.everySeconds ?? 20);
		if (t.nextGesture < 0) {
			t.nextGesture = this.now + r * (.5 + P$6(e.id, Vn));
			return;
		}
		if (this.now < t.nextGesture) return;
		let i = t.gestures++;
		this.gesture(e.id, n.clips[Math.floor(P$6(e.id, Hn, i) * n.clips.length)]), t.nextGesture = this.now + r * (.75 + .5 * P$6(e.id, Vn, t.gestures));
	}
	route(e, t, n, r) {
		let i = this.routes.get(e.id);
		if (i && i.waypoints === n && i.index === r) return i.steps;
		let a = Fn(this.navigation, e, t.position, n[r]);
		return this.routes.set(e.id, {
			waypoints: n,
			index: r,
			steps: a
		}), a;
	}
	move(e, t, n) {
		let r = e.navigation;
		if (r?.state !== "moving" || !Number.isFinite(r.speed) || r.speed <= 0) return;
		let i = r.speed * n;
		for (let n = r.currentIndex; n < r.waypoints.length; n++) {
			let a = this.route(e, t, r.waypoints, n);
			for (; a.length > 0;) {
				let e = a[0], n = e[0] - t.position[0], r = e[1] - t.position[1], o = e[2] - t.position[2], s = Math.hypot(n, r, o);
				if (s > 0) {
					let e = Math.min(1, i / s);
					t.position[0] += n * e, t.position[1] += r * e, t.position[2] += o * e, Math.hypot(n, o) > 1e-9 && (t.heading = Math.atan2(n, o)), t.moved = !0;
				}
				if (s > i + 1e-9 || (i = Math.max(0, i - s), a.shift(), i === 0 && a.length > 0)) return;
			}
			this.routes.delete(e.id), this.store.getState().advanceNavigation(e.id, [...t.position]), t.sourcePosition = this.store.getState().instances.get(e.id).position;
			let o = e.behavior?.pauseSeconds;
			if (n === r.waypoints.length - 1 && o !== void 0 && (t.nextDecision = this.now + Math.max(0, o)), i === 0) break;
		}
	}
})();
function Yn(e, t, { legacyBlueprintRegistry: n }) {
	return {
		addTemplate: (t) => e((e) => {
			e.templates.set(t.id, t);
		}),
		updateTemplate: (t, n) => e((e) => {
			let r = e.templates.get(t);
			r && e.templates.set(t, {
				...r,
				...n
			});
		}),
		removeTemplate: (t) => e((e) => {
			e.templates.delete(t);
		}),
		addCategory: (t) => e((e) => {
			e.categories.set(t.id, t);
		}),
		updateCategory: (t, n) => e((e) => {
			let r = e.categories.get(t);
			r && e.categories.set(t, {
				...r,
				...n
			});
		}),
		removeCategory: (t) => e((e) => {
			e.categories.delete(t);
		}),
		addClothingSet: (t) => e((e) => {
			e.clothingSets.set(t.id, t);
		}),
		updateClothingSet: (t, n) => e((e) => {
			let r = e.clothingSets.get(t);
			r && e.clothingSets.set(t, {
				...r,
				...n
			});
		}),
		removeClothingSet: (t) => e((e) => {
			e.clothingSets.delete(t);
		}),
		addClothingCategory: (t) => e((e) => {
			e.clothingCategories.set(t.id, t);
		}),
		updateClothingCategory: (t, n) => e((e) => {
			let r = e.clothingCategories.get(t);
			r && e.clothingCategories.set(t, {
				...r,
				...n
			});
		}),
		removeClothingCategory: (t) => e((e) => {
			e.clothingCategories.delete(t);
		}),
		addAnimation: (t) => e((e) => {
			e.animations.set(t.id, t);
		}),
		updateAnimation: (t, n) => e((e) => {
			let r = e.animations.get(t);
			r && e.animations.set(t, {
				...r,
				...n
			});
		}),
		removeAnimation: (t) => e((e) => {
			e.animations.delete(t);
		}),
		addBrainBlueprint: (t) => e((e) => {
			e.brainBlueprints.set(t.id, t), n && I$3(t);
		}),
		updateBrainBlueprint: (t, r) => e((e) => {
			let i = e.brainBlueprints.get(t);
			if (!i) return;
			let a = {
				...i,
				...r
			};
			e.brainBlueprints.set(t, a), n && I$3(a);
		}),
		removeBrainBlueprint: (t) => e((e) => {
			e.brainBlueprints.delete(t), n && Xt(t);
		}),
		setSelectedTemplate: (t) => e((e) => {
			e.selectedTemplateId = t;
		}),
		setSelectedCategory: (t) => e((e) => {
			e.selectedCategoryId = t;
			let n = e.categories.get(t);
			if (n && n.templateIds.length > 0) {
				let t = n.templateIds[0];
				t && (e.selectedTemplateId = t);
			} else delete e.selectedTemplateId;
		}),
		setSelectedInstance: (t) => e((e) => {
			e.selectedInstanceId = t;
		}),
		setSelectedClothingSet: (t) => e((e) => {
			e.selectedClothingSetId = t;
		}),
		setSelectedClothingCategory: (t) => e((e) => {
			e.selectedClothingCategoryId = t;
			let n = e.clothingCategories.get(t);
			if (n && n.clothingSetIds.length > 0) {
				let t = n.clothingSetIds[0];
				t && (e.selectedClothingSetId = t);
			} else delete e.selectedClothingSetId;
		})
	};
}
var q$4 = (() => .75)();
var Xn = (() => ({
	height: 1.8,
	radius: .32,
	interactionRadius: 1.6
}))();
var J$1 = (() => ({
	mode: "reinforcement",
	policyId: "openai",
	autoRespond: !1,
	prompt: "Respond as an in-world NPC when a dialogue system is connected."
}))();
var Zn = (() => ({
	enabled: !0,
	sightRadius: 8,
	hearingRadius: 4,
	fieldOfView: 110
}))();
var Y$3 = (() => ({
	mode: "idle",
	speed: 2.2,
	loop: !0,
	wanderRadius: 4,
	waitSeconds: 1.5,
	idleAnimation: "idle",
	moveAnimation: "walk",
	arriveAnimation: "idle"
}))();
var X$3 = (() => ({
	green: "/gltf/trainer_green.glb",
	red: "/gltf/trainer_red.glb"
}))();
var Z$1 = (() => "trainer-green")();
var Qn = (() => /(^|\/)gltf\/(ally[^/]*|formal|hat_[abc]|glass_a|super_glass)\.glb$/)();
var $n = (() => ((e) => e.filter((e) => !Qn.test(e.url))))();
function er(e) {
	e.templates.forEach((e) => {
		let t = $n(e.baseParts);
		t.length !== e.baseParts.length && (e.baseParts = t, e.fullModelUrl ??= e.id === "oneyee" ? X$3.red : X$3.green);
	}), e.clothingSets.forEach((t, n) => {
		t.parts = $n(t.parts), !t.parts.length && (e.clothingSets.delete(n), e.clothingCategories.forEach((e) => {
			e.clothingSetIds = e.clothingSetIds.filter((e) => e !== n);
		}));
	}), e.instances.forEach((e) => {
		e.customParts &&= $n(e.customParts);
	});
}
function tr(e) {
	e.instances.forEach((t, n) => {
		let r = t.brain;
		if (!r) {
			e.instances.set(n, {
				...t,
				brain: { ...J$1 }
			});
			return;
		}
		r.mode === "reinforcement" && r.policyId === void 0 && e.instances.set(n, {
			...t,
			brain: {
				...r,
				policyId: J$1.policyId
			}
		});
	});
}
function nr(e, t) {
	if (e.initialized) {
		er(e), tr(e);
		return;
	}
	e.animations.set("idle", {
		id: "idle",
		name: "대기",
		loop: !0,
		speed: 1
	}), e.animations.set("walk", {
		id: "walk",
		name: "걷기",
		loop: !0,
		speed: 1
	}), e.animations.set("run", {
		id: "run",
		name: "달리기",
		loop: !0,
		speed: 1.5
	});
	let n = {
		id: "npc-blueprint-wander",
		name: "주변 돌아다니기",
		description: "이동을 쉬고 있을 때 주변의 새 목적지로 이동합니다.",
		nodes: [
			{
				id: "start",
				type: "start",
				label: "시작"
			},
			{
				id: "idle-check",
				type: "condition",
				label: "이동 대기 중",
				condition: { type: "navigationIdle" }
			},
			{
				id: "wander",
				type: "action",
				label: "돌아다니기",
				action: {
					type: "wander",
					radius: 4,
					speed: 2.2,
					waitSeconds: 1.5
				}
			}
		],
		edges: [{
			id: "start-idle",
			source: "start",
			target: "idle-check",
			branch: "next"
		}, {
			id: "idle-wander",
			source: "idle-check",
			target: "wander",
			branch: "true"
		}]
	}, r = {
		id: "npc-blueprint-greet-nearest",
		name: "가까운 이웃에게 인사",
		description: "발견한 NPC 중 가장 가까운 대상에게 다가가 인사합니다.",
		nodes: [
			{
				id: "start",
				type: "start",
				label: "시작"
			},
			{
				id: "see-any",
				type: "condition",
				label: "발견한 대상 있음",
				condition: { type: "perceivedAny" }
			},
			{
				id: "look",
				type: "action",
				label: "가까운 대상에게 이동",
				action: {
					type: "moveToTarget",
					target: { type: "nearestPerceived" },
					speed: 1.2,
					animationId: "walk"
				}
			},
			{
				id: "speak",
				type: "action",
				label: "말하기",
				action: {
					type: "speak",
					text: "안녕?",
					duration: 2
				}
			}
		],
		edges: [
			{
				id: "start-see",
				source: "start",
				target: "see-any",
				branch: "next"
			},
			{
				id: "see-look",
				source: "see-any",
				target: "look",
				branch: "true"
			},
			{
				id: "look-speak",
				source: "look",
				target: "speak",
				branch: "next"
			}
		]
	};
	e.brainBlueprints.set(n.id, n), e.brainBlueprints.set(r.id, r), t && (I$3(n), I$3(r)), e.categories.set("humanoid", {
		id: "humanoid",
		name: "캐릭터",
		description: "사람 형태의 캐릭터",
		templateIds: [Z$1, "trainer-red"]
	}), e.templates.set(Z$1, {
		id: Z$1,
		name: "초록 트레이너",
		category: "humanoid",
		fullModelUrl: X$3.green,
		baseParts: [],
		clothingParts: [],
		defaultAnimation: "idle"
	}), e.templates.set("trainer-red", {
		id: "trainer-red",
		name: "빨간 트레이너",
		category: "humanoid",
		fullModelUrl: X$3.red,
		baseParts: [],
		clothingParts: [],
		defaultAnimation: "idle"
	}), e.selectedCategoryId = "humanoid", e.selectedTemplateId = Z$1, tr(e), e.initialized = !0;
}
function rr(e) {
	return e.behavior?.idleAnimation ?? e.behavior?.arriveAnimation ?? "idle";
}
function ir(e, t) {
	return e.behavior?.moveAnimation ?? (t >= 3.8 ? "run" : "walk");
}
function Q$1(e, t) {
	let n = {
		...e.behavior ?? Y$3,
		...t
	}, r = {
		...e,
		behavior: n
	};
	return n.mode === "idle" ? (r.currentAnimation = n.idleAnimation ?? "idle", delete r.navigation) : t.moveAnimation !== void 0 && (r.currentAnimation = t.moveAnimation), r;
}
function ar(e, t, n) {
	return {
		...e,
		navigation: {
			waypoints: t,
			currentIndex: 0,
			speed: n,
			state: "moving"
		},
		currentAnimation: ir(e, n)
	};
}
function or(e) {
	let t = {
		...e,
		currentAnimation: rr(e)
	};
	return delete t.navigation, t;
}
function $$1(e, t, n, r) {
	let i = e.instances.get(t);
	if (!i) return;
	let a = n.type === "moveTo" || n.type === "patrol" || n.type === "wander" ? n.speed ?? i.behavior?.speed ?? Y$3.speed : 0, o;
	switch (n.type) {
		case "idle":
			o = or(Q$1(i, {
				mode: "idle",
				...n.animationId ? {
					idleAnimation: n.animationId,
					arriveAnimation: n.animationId
				} : {}
			})), n.animationId && (o.currentAnimation = n.animationId);
			break;
		case "moveTo":
			o = ar(n.animationId ? Q$1(i, { moveAnimation: n.animationId }) : i, [n.target], a);
			break;
		case "patrol": {
			let e = n.waypoints, t = n.loop ?? i.behavior?.loop ?? !0;
			if (e.length === 0) return;
			let r = ([e, , t]) => Math.hypot(i.position[0] - e, i.position[2] - t), s = !t && e.length > 1 && r(e[e.length - 1]) < r(e[0]);
			o = ar(Q$1(i, {
				mode: "patrol",
				waypoints: e,
				speed: a,
				loop: t,
				...n.animationId ? { moveAnimation: n.animationId } : {}
			}), s ? e.slice(0, -1).reverse() : e, a);
			break;
		}
		case "wander":
			o = Q$1(i, {
				mode: "wander",
				speed: a,
				wanderRadius: n.radius ?? i.behavior?.wanderRadius ?? Y$3.wanderRadius ?? 4,
				waitSeconds: n.waitSeconds ?? i.behavior?.waitSeconds ?? Y$3.waitSeconds ?? 1.5
			});
			break;
		case "playAnimation":
			o = {
				...i,
				currentAnimation: n.animationId
			};
			break;
		case "lookAt":
			o = {
				...i,
				rotation: [
					i.rotation[0],
					Math.atan2(n.target[0] - i.position[0], n.target[2] - i.position[2]),
					i.rotation[2]
				]
			};
			break;
		case "speak": return;
		case "interact":
			o = {
				...i,
				metadata: {
					...i.metadata,
					lastInteractionTargetId: n.targetId
				}
			};
			break;
		case "remember":
			r(t), o = {
				...i,
				brain: {
					...i.brain ?? J$1,
					memory: {
						...i.brain?.memory ?? {},
						[n.key]: n.value
					}
				}
			};
			break;
		default: return;
	}
	e.instances.set(t, o);
}
function sr$1(e, t, { invalidateBrainRequests: n }) {
	return {
		addInstance: (t) => e((e) => {
			n(t.id), e.instances.set(t.id, t);
		}),
		updateInstance: (t, r) => e((e) => {
			let i = e.instances.get(t);
			i && ((r.brain !== void 0 || r.templateId !== void 0) && n(t), e.instances.set(t, {
				...i,
				...r
			}));
		}),
		removeInstance: (t) => e((e) => {
			n(t), e.instances.delete(t);
		}),
		createInstanceFromTemplate: (e, n) => {
			let r = t().templates.get(e);
			if (!r) return;
			let i = n$3("npc"), a = [...t().instances.values()].filter((t) => t.templateId === e).length, o = t().selectedClothingSetId || r.defaultClothingSet, s = [], c = t().previewAccessories.hat;
			if (c) {
				let e = t().clothingSets.get(c)?.parts[0];
				e && s.push(e);
			}
			let l = t().previewAccessories.glasses;
			if (l) {
				let e = t().clothingSets.get(l)?.parts[0];
				e && s.push(e);
			}
			let u = {
				id: i,
				templateId: e,
				name: `${r.name} ${a + 1}`,
				position: n,
				rotation: [
					0,
					0,
					0
				],
				scale: [
					q$4,
					q$4,
					q$4
				],
				...r.defaultAnimation ? { currentAnimation: r.defaultAnimation } : {},
				...o ? { currentClothingSetId: o } : {},
				...s.length > 0 ? { customParts: s } : {},
				volume: { ...Xn },
				brain: { ...J$1 },
				perception: { ...Zn },
				behavior: { ...Y$3 },
				events: []
			};
			t().addInstance(u), t().setSelectedInstance(i);
		},
		updateInstancePart: (t, n, r) => e((e) => {
			let i = e.instances.get(t);
			if (!i) return;
			let a = i.customParts || [], o = a.findIndex((e) => e.id === n);
			if (o >= 0) {
				let e = a[o];
				a[o] = {
					...e,
					...r,
					id: e.id,
					type: e.type,
					url: e.url
				};
			} else a.push({
				id: n,
				type: r.type ?? "accessory",
				url: r.url ?? "",
				...r.category === void 0 ? {} : { category: r.category },
				...r.position === void 0 ? {} : { position: r.position },
				...r.rotation === void 0 ? {} : { rotation: r.rotation },
				...r.scale === void 0 ? {} : { scale: r.scale },
				...r.color === void 0 ? {} : { color: r.color },
				...r.metadata === void 0 ? {} : { metadata: r.metadata }
			});
			e.instances.set(t, {
				...i,
				customParts: a
			});
		}),
		changeInstanceClothing: (t, n) => e((e) => {
			let r = e.instances.get(t);
			r && e.instances.set(t, {
				...r,
				currentClothingSetId: n
			});
		}),
		updateInstanceVolume: (t, n) => e((e) => {
			let r = e.instances.get(t);
			r && e.instances.set(t, {
				...r,
				volume: {
					...r.volume ?? Xn,
					...n
				}
			});
		}),
		updateInstanceBrain: (t, r) => e((e) => {
			let i = e.instances.get(t);
			i && (n(t), e.instances.set(t, {
				...i,
				brain: {
					...i.brain ?? J$1,
					...r
				}
			}));
		}),
		updateInstancePerception: (t, n) => e((e) => {
			let r = e.instances.get(t);
			r && e.instances.set(t, {
				...r,
				perception: {
					...r.perception ?? Zn,
					...n
				}
			});
		}),
		updateInstanceBehavior: (t, n) => e((e) => {
			let r = e.instances.get(t);
			r && e.instances.set(t, Q$1(r, n));
		}),
		applyNPCDecisions: (t) => {
			t.some((e) => e.decision) && e((e) => {
				for (let { instanceId: r, decision: i } of t) if (i) for (let t of i.actions) $$1(e, r, t, n);
			});
		},
		executeInstanceAction: (t, r) => e((e) => {
			$$1(e, t, r, n);
		}),
		executeInstanceActions: (t, r) => {
			r.length !== 0 && e((e) => {
				for (let i of r) $$1(e, t, i, n);
			});
		},
		addInstanceEvent: (t, n) => e((e) => {
			let r = e.instances.get(t);
			if (r) {
				let i = (r.events ?? []).filter((e) => e.id !== n.id);
				i.push(n), e.instances.set(t, {
					...r,
					events: i
				});
			}
		}),
		removeInstanceEvent: (t, n) => e((e) => {
			let r = e.instances.get(t);
			if (r && r.events) {
				let i = r.events.filter((e) => e.id !== n);
				e.instances.set(t, {
					...r,
					events: i
				});
			}
		}),
		setPreviewAccessory: (t, n) => e((e) => {
			n ? e.previewAccessories[t] = n : delete e.previewAccessories[t];
		}),
		setNavigation: (t, n, r = 3) => e((e) => {
			let i = e.instances.get(t);
			i && n.length > 0 && e.instances.set(t, ar(i, n, r));
		}),
		advanceNavigation: (t, n) => e((e) => {
			let r = e.instances.get(t);
			if (!r?.navigation || r.navigation.state !== "moving") return;
			let i = n ? {
				...r,
				position: n
			} : r, a = r.navigation, o = a.currentIndex + 1;
			o >= a.waypoints.length ? e.instances.set(t, {
				...i,
				navigation: {
					...a,
					state: "arrived",
					currentIndex: o
				},
				currentAnimation: rr(i)
			}) : e.instances.set(t, {
				...i,
				navigation: {
					...a,
					currentIndex: o
				}
			});
		}),
		clearNavigation: (t) => e((e) => {
			let n = e.instances.get(t);
			n && e.instances.set(t, or(n));
		}),
		updateNavigationPosition: (t, n) => e((e) => {
			let r = e.instances.get(t);
			r && e.instances.set(t, {
				...r,
				position: n
			});
		})
	};
}
function cr(e = !1, t = () => {}) {
	enableMapSet();
	let n = {
		legacyBlueprintRegistry: e,
		invalidateBrainRequests: t
	};
	return create()(immer((t, r) => ({
		initialized: !1,
		templates: new Map(),
		instances: new Map(),
		categories: new Map(),
		clothingSets: new Map(),
		clothingCategories: new Map(),
		animations: new Map(),
		brainBlueprints: new Map(),
		previewAccessories: {},
		initializeDefaults: () => t((t) => nr(t, e)),
		...Yn(t, r, n),
		...sr$1(t, r, n)
	})));
}
function lr$1(e = {}) {
	let t = cr(!1, e.onInvalidateBrain);
	if (e.onInvalidateBrain) {
		let n = t.setState;
		t.setState = ((...r) => {
			e.onInvalidateBrain(), Reflect.apply(n, t, r);
		});
	}
	return t;
}
var ur = (() => t$6("npc"))();
function e$3(e) {
	let t = [], n = 0;
	return () => {
		let r = e();
		return (r.length !== t.length || r.some((e, n) => !Object.is(e, t[n]))) && n++, t = r, n;
	};
}
var i$5 = (() => [
	"sun",
	"mon",
	"tue",
	"wed",
	"thu",
	"fri",
	"sat"
])();
var a$4 = (() => 30)();
var o$5 = (() => 12)();
var c$5 = (() => 60)();
var l$4 = (() => 1440)();
var u$4 = (() => l$4 * a$4)();
var d$5 = (() => u$4 * o$5)();
function f$6(e) {
	return e >= 3 && e <= 5 ? "spring" : e >= 6 && e <= 8 ? "summer" : e >= 9 && e <= 11 ? "autumn" : "winter";
}
function p$4(e) {
	let t = Math.max(0, Math.floor(e)), n = Math.floor(t / d$5), r = t % d$5, a = Math.floor(r / u$4), o = r % u$4, s = Math.floor(o / l$4), p = o % l$4, m = Math.floor(p / c$5), h = p % c$5, g = i$5[Math.floor(t / l$4) % 7], _ = a + 1, v = s + 1;
	return {
		year: n + 1,
		month: _,
		day: v,
		hour: m,
		minute: h,
		weekday: g,
		season: f$6(_),
		totalMinutes: t
	};
}
function m$5(e, t) {
	return t <= 0 ? 0 : e / 1e3 / t;
}
function h$4(e, t) {
	return Math.floor(e / l$4) !== Math.floor(t / l$4);
}
function g$4(e, t) {
	return Math.floor(e / c$5) !== Math.floor(t / c$5);
}
var y$4 = (() => 1)();
var b$3 = (() => 480)();
var x$3 = (() => 6e4)();
function S$2(e, t, n) {
	e.forEach((e) => {
		try {
			e({
				kind: t,
				time: n
			});
		} catch {}
	});
}
function C$1() {
	let e = b$3, t = b$3, n = (n) => (n.totalMinutes !== t && (e = t = n.totalMinutes), e);
	return create((r, i) => ({
		mode: "scaled",
		scale: y$4,
		hydrationRevision: 0,
		startEpochMs: Date.now() - b$3 * x$3,
		totalMinutes: b$3,
		paused: !1,
		time: p$4(b$3),
		listeners: new Set(),
		tick: (a) => {
			let o = i();
			if (o.paused || a <= 0 || (e = o.mode === "scaled" ? n(o) + m$5(a, o.scale) : (Date.now() - o.startEpochMs) / x$3, Math.floor(e) === Math.floor(o.totalMinutes))) return;
			let s = h$4(o.totalMinutes, e), c = g$4(o.totalMinutes, e), l = p$4(e);
			t = e, r({
				totalMinutes: e,
				time: l
			}), c && S$2(o.listeners, "newHour", l), s && S$2(o.listeners, "newDay", l);
		},
		exactMinutes: () => n(i()),
		setScale: (e) => r({ scale: Math.max(.001, e) }),
		setMode: (e) => {
			e !== i().mode && r({
				mode: e,
				startEpochMs: Date.now() - n(i()) * x$3
			});
		},
		setTotalMinutes: (n) => {
			e = t = n, r({
				totalMinutes: n,
				time: p$4(n),
				startEpochMs: Date.now() - n * x$3
			});
		},
		pause: () => r({ paused: !0 }),
		resume: () => {
			i().paused && r({
				paused: !1,
				startEpochMs: Date.now() - n(i()) * x$3
			});
		},
		addListener: (e) => {
			let t = i();
			return t.listeners.add(e), () => {
				t.listeners.delete(e);
			};
		},
		serialize: () => {
			let e = i();
			return {
				version: 1,
				totalMinutes: n(e),
				startEpochMs: e.startEpochMs,
				mode: e.mode,
				scale: e.scale,
				pausedAt: e.paused ? Date.now() : null
			};
		},
		prepareHydrate: (n) => {
			if (n == null) return () => {};
			if (typeof n != "object" || n.version !== 1 || ![
				n.totalMinutes,
				n.startEpochMs,
				n.scale
			].every((e) => typeof e == "number" && Number.isFinite(e) && e >= 0) || n.scale === 0 || n.mode !== "scaled" && n.mode !== "realtime" || n.pausedAt !== null && (typeof n.pausedAt != "number" || !Number.isFinite(n.pausedAt) || n.pausedAt < 0)) throw TypeError("Invalid time snapshot");
			let { totalMinutes: i, mode: a, scale: o, startEpochMs: s } = n, c = n.pausedAt !== null, l = p$4(i);
			return () => {
				e = t = i, r((e) => ({
					totalMinutes: i,
					time: l,
					mode: a,
					scale: o,
					startEpochMs: s,
					paused: c,
					hydrationRevision: e.hydrationRevision + 1
				}));
			};
		},
		hydrate: (e) => i().prepareHydrate(e)()
	}));
}
var w$2 = (() => createContext(null))();
var T$4 = (() => w$2.Provider)();
var { useStore: E$4, useStoreApi: D$3 } = (() => a$5("useTimeStore", C$1, () => useContext(w$2)))();
var i$4 = (() => [
	"sunny",
	"cloudy",
	"rain",
	"snow",
	"storm",
	"wind"
])();
function a$3(e) {
	let t = e | 0 || 1;
	return () => (t = t * 1664525 + 1013904223 | 0, (t >>> 0) / 4294967295);
}
var o$4 = (() => [
	"sunny",
	"sunny",
	"sunny",
	"cloudy"
])();
var s$4 = (() => [
	"rain",
	"rain",
	"cloudy",
	"storm",
	"sunny"
])();
var c$4 = (() => [
	"snow",
	"snow",
	"cloudy",
	"sunny"
])();
function l$3(e) {
	return e === "winter" ? c$4 : e === "autumn" || e === "spring" ? s$4 : o$4;
}
function u$3(e) {
	if (!e || typeof e != "object" || !Number.isSafeInteger(e.day) || e.day < 0 || !i$4.includes(e.kind) || typeof e.intensity != "number" || !Number.isFinite(e.intensity) || e.intensity < 0 || e.intensity > 1) throw TypeError("Invalid weather entry");
	return {
		day: e.day,
		kind: e.kind,
		intensity: e.intensity
	};
}
function d$4() {
	return create((e, t) => ({
		current: null,
		history: [],
		rollForDay: (n, r) => {
			let i = t().current;
			if (i && i.day === n) return i;
			let o = a$3(n * 6151 + 7919), s = l$3(r), c = {
				day: n,
				kind: s[Math.floor(o() * s.length)] ?? "sunny",
				intensity: .4 + o() * .6
			};
			return e({
				current: c,
				history: [...t().history.slice(-29), c]
			}), c;
		},
		setWeather: (n, r = .7, i) => {
			let a = {
				day: i ?? t().current?.day ?? 0,
				kind: n,
				intensity: r
			};
			e({
				current: a,
				history: [...t().history.slice(-29), a]
			});
		},
		isPrecipitating: () => {
			let e = t().current;
			return !!e && (e.kind === "rain" || e.kind === "snow" || e.kind === "storm");
		},
		fishingBonus: () => {
			let e = t().current;
			return e ? e.kind === "rain" || e.kind === "storm" ? .2 : e.kind === "cloudy" ? .1 : 0 : 0;
		},
		bugBonus: () => {
			let e = t().current;
			return e ? e.kind === "sunny" ? .15 : e.kind === "rain" || e.kind === "storm" || e.kind === "snow" ? -.5 : 0 : 0;
		},
		serialize: () => ({
			version: 1,
			current: t().current ? { ...t().current } : null,
			history: t().history.map((e) => ({ ...e }))
		}),
		prepareHydrate: (t) => {
			if (t == null) return () => {};
			if (typeof t != "object" || t.version !== 1 || !Array.isArray(t.history)) throw TypeError("Invalid weather snapshot");
			let n = t.current === null ? null : u$3(t.current), r = Array.from(t.history, u$3);
			return () => e({
				current: n,
				history: r
			});
		},
		hydrate: (e) => t().prepareHydrate(e)()
	}));
}
var f$5 = (() => t$6("weather"))();
var { useStore: p, useStoreApi: m$4 } = (() => a$5("useWeatherStore", d$4, () => r()?.weatherStore))();
var m$3 = (() => ({
	minimap: {
		enabled: !0,
		position: "bottom-right",
		size: 200,
		opacity: .9,
		showZoom: !0,
		showCompass: !0,
		updateInterval: 33
	},
	tooltip: {
		enabled: !0,
		delay: 500,
		fadeSpeed: 200,
		maxWidth: 300,
		fontSize: 14
	},
	hud: {
		enabled: !0,
		opacity: .9,
		showHealthBar: !0,
		showManaBar: !0,
		showExperienceBar: !0
	},
	modal: {
		closeOnEscape: !0,
		closeOnBackdrop: !0,
		backdropOpacity: .5
	},
	notifications: {
		maxCount: 5,
		autoHideDuration: 5e3,
		position: "top-right"
	},
	speechBalloon: {
		enabled: !0,
		fontSize: 80,
		padding: 30,
		borderRadius: 80,
		borderWidth: 1,
		borderColor: "#000000",
		maxWidth: 100,
		backgroundColor: "rgba(255, 255, 255, 0.95)",
		textColor: "#000000",
		fadeDistance: 20,
		scaleMultiplier: 2,
		defaultOffset: {
			x: 0,
			y: 4.5,
			z: 0
		}
	}
}))();
var h = (() => i$6(() => create((e) => ({
	config: m$3,
	updateConfig: (t) => e((e) => ({ config: {
		...e.config,
		...t
	} })),
	updateMinimapConfig: (t) => e((e) => ({ config: {
		...e.config,
		minimap: {
			...e.config.minimap,
			...t
		}
	} })),
	updateTooltipConfig: (t) => e((e) => ({ config: {
		...e.config,
		tooltip: {
			...e.config.tooltip,
			...t
		}
	} })),
	updateHudConfig: (t) => e((e) => ({ config: {
		...e.config,
		hud: {
			...e.config.hud,
			...t
		}
	} })),
	updateModalConfig: (t) => e((e) => ({ config: {
		...e.config,
		modal: {
			...e.config.modal,
			...t
		}
	} })),
	updateNotificationsConfig: (t) => e((e) => ({ config: {
		...e.config,
		notifications: {
			...e.config.notifications,
			...t
		}
	} })),
	updateSpeechBalloonConfig: (t) => e((e) => ({ config: {
		...e.config,
		speechBalloon: {
			...e.config.speechBalloon,
			...t
		}
	} })),
	resetConfig: () => e({ config: m$3 })
}))))();
var T$3 = (() => [
	"intel",
	"mali",
	"adreno 3",
	"adreno 4",
	"powervr"
])();
var E$3 = (() => [
	"swiftshader",
	"llvmpipe",
	"software"
])();
var D$2 = (() => [
	"rtx",
	"radeon rx",
	"apple m",
	"apple a1",
	"apple a2"
])();
function O$6(e) {
	let t = e.getExtension("WEBGL_debug_renderer_info");
	return {
		webgl2: typeof WebGL2RenderingContext < "u" && e instanceof WebGL2RenderingContext,
		maxTextureSize: e.getParameter(e.MAX_TEXTURE_SIZE) || 0,
		rendererName: t ? String(e.getParameter(t.UNMASKED_RENDERER_WEBGL) || "") : "",
		vendorName: t ? String(e.getParameter(t.UNMASKED_VENDOR_WEBGL) || "") : ""
	};
}
function j$3() {
	let e = document.createElement("canvas"), t = e.getContext("webgl2") ?? e.getContext("webgl");
	if (!t) return {
		webgl2: !1,
		maxTextureSize: 0,
		rendererName: "",
		vendorName: ""
	};
	let n = O$6(t);
	return t.getExtension("WEBGL_lose_context")?.loseContext(), n;
}
function M$4(e) {
	if (typeof window > "u" || typeof document > "u") return {
		webgl2: !1,
		maxTextureSize: 0,
		rendererName: "",
		vendorName: "",
		cores: 4,
		memory: 4,
		isMobile: !1,
		pixelRatio: 1
	};
	let { webgl2: t, maxTextureSize: n, rendererName: r, vendorName: i } = e ?? j$3();
	return {
		webgl2: t,
		maxTextureSize: n,
		rendererName: r,
		vendorName: i,
		cores: navigator.hardwareConcurrency ?? 4,
		memory: navigator.deviceMemory ?? 4,
		isMobile: /android|iphone|ipad|ipod|mobile|opera mini/i.test(navigator.userAgent),
		pixelRatio: Math.min(window.devicePixelRatio || 1, 2)
	};
}
function N$4(e) {
	let t = e.rendererName.toLowerCase();
	return E$3.some((e) => t.includes(e)) ? "low" : e.isMobile ? D$2.some((e) => t.includes(e)) ? "medium" : "low" : T$3.some((e) => t.includes(e)) ? e.cores >= 8 && e.memory >= 8 ? "medium" : "low" : D$2.some((e) => t.includes(e)) || e.cores >= 8 && e.memory >= 8 && e.webgl2 ? "high" : e.cores >= 4 && e.memory >= 4 ? "medium" : "low";
}
function P$5(e) {
	return e === "high" ? {
		tier: e,
		instanceScale: 1,
		pixelRatio: 2,
		shadowMapSize: 2048,
		postprocess: !0
	} : e === "medium" ? {
		tier: e,
		instanceScale: .7,
		pixelRatio: 1.5,
		shadowMapSize: 1024,
		postprocess: !0
	} : {
		tier: e,
		instanceScale: .4,
		pixelRatio: 1,
		shadowMapSize: 512,
		postprocess: !1
	};
}
function F$2(e) {
	let t = M$4(e);
	return {
		profile: P$5(N$4(t)),
		capabilities: t
	};
}
var I$2 = (() => P$5("medium"))();
var L$2 = (() => i$6(() => create((e) => ({
	profile: I$2,
	capabilities: null,
	manualOverride: !1,
	detect: (t) => {
		let { profile: n, capabilities: r } = F$2(t);
		e({
			profile: n,
			capabilities: r,
			manualOverride: !1
		});
	},
	setTier: (t) => {
		e({
			profile: P$5(t),
			manualOverride: !0
		});
	},
	resetAuto: () => {
		let { profile: t, capabilities: n } = F$2();
		e({
			profile: t,
			capabilities: n,
			manualOverride: !1
		});
	}
}))))();
var Ar = (() => [
	{
		type: "none",
		labelEn: "Bare soil",
		labelKo: "빈 밭"
	},
	{
		type: "lettuce",
		labelEn: "Lettuce",
		labelKo: "상추"
	},
	{
		type: "cabbage",
		labelEn: "Cabbage",
		labelKo: "양배추"
	},
	{
		type: "carrot",
		labelEn: "Carrot",
		labelKo: "당근"
	},
	{
		type: "potato",
		labelEn: "Potato",
		labelKo: "감자"
	},
	{
		type: "tomato",
		labelEn: "Tomato",
		labelKo: "토마토"
	},
	{
		type: "corn",
		labelEn: "Corn",
		labelKo: "옥수수"
	},
	{
		type: "wheat",
		labelEn: "Wheat",
		labelKo: "밀"
	},
	{
		type: "rice",
		labelEn: "Rice",
		labelKo: "벼"
	},
	{
		type: "pumpkin",
		labelEn: "Pumpkin",
		labelKo: "호박"
	},
	{
		type: "melon",
		labelEn: "Melon",
		labelKo: "멜론"
	},
	{
		type: "strawberry",
		labelEn: "Strawberry",
		labelKo: "딸기"
	},
	{
		type: "sunflower",
		labelEn: "Sunflower",
		labelKo: "해바라기"
	},
	{
		type: "tulip",
		labelEn: "Tulips",
		labelKo: "튤립"
	},
	{
		type: "lavender",
		labelEn: "Lavender",
		labelKo: "라벤더"
	},
	{
		type: "herb",
		labelEn: "Herbs",
		labelKo: "허브"
	}
])();
var jr = (() => [
	{
		type: "tilled",
		labelEn: "Tilled",
		labelKo: "갈아엎은 흙"
	},
	{
		type: "watered",
		labelEn: "Watered",
		labelKo: "물 준 흙"
	},
	{
		type: "dry",
		labelEn: "Dry",
		labelKo: "마른 흙"
	},
	{
		type: "paddy",
		labelEn: "Paddy",
		labelKo: "논"
	},
	{
		type: "fallow",
		labelEn: "Fallow",
		labelKo: "묵은 밭"
	}
])();
var Mr = (() => [
	{
		type: "sprout",
		labelEn: "Sprouts",
		labelKo: "새싹"
	},
	{
		type: "young",
		labelEn: "Growing",
		labelKo: "자라는 중"
	},
	{
		type: "ripe",
		labelEn: "Ripe",
		labelKo: "다 자람"
	}
])();
var Nr = (() => [{
	type: "x",
	labelEn: "East–west rows",
	labelKo: "가로 이랑"
}, {
	type: "z",
	labelEn: "North–south rows",
	labelKo: "세로 이랑"
}])();
var Pr = (() => [
	{
		type: "ridge",
		labelEn: "Earth ridge",
		labelKo: "흙두둑"
	},
	{
		type: "wood",
		labelEn: "Wooden edging",
		labelKo: "나무 테두리"
	},
	{
		type: "none",
		labelEn: "Open",
		labelKo: "테두리 없음"
	}
])();
var ci = (() => new Set())();
function li() {
	return ci.size;
}

function Ii(e) {
	return e.map(([e, t, n, r]) => ({
		id: `nature-${e.split("/").at(-1)}`,
		label: t,
		category: "nature",
		fallbackKind: "generic",
		defaultScale: n,
		defaultColor: "#6fae5b",
		modelUrl: `gltf/nature/${e}.glb`,
		...r ? { shadow: r } : {}
	}));
}
function Li(e) {
	return Fi.find((t) => t.id === e);
}
var so = (() => ({
	lettuce: {
		soil: "tilled",
		row: .5,
		gap: .42,
		height: .24,
		canopy: "#8cc45a",
		cover: .85
	},
	cabbage: {
		soil: "tilled",
		row: .6,
		gap: .55,
		height: .32,
		canopy: "#9cc98f",
		cover: .9
	},
	carrot: {
		soil: "tilled",
		row: .4,
		gap: .16,
		height: .34,
		canopy: "#5f9e3c",
		cover: .6
	},
	potato: {
		soil: "tilled",
		row: .6,
		gap: .45,
		height: .42,
		canopy: "#4f8a3a",
		cover: .95
	},
	tomato: {
		soil: "tilled",
		row: .8,
		gap: .6,
		height: 1.25,
		canopy: "#4d7f34",
		cover: .6
	},
	corn: {
		soil: "tilled",
		row: .8,
		gap: .42,
		height: 2,
		canopy: "#6d9c3c",
		cover: .75
	},
	wheat: {
		soil: "tilled",
		row: .25,
		gap: .2,
		height: .85,
		canopy: "#dcb65a",
		cover: 1
	},
	rice: {
		soil: "paddy",
		row: .45,
		gap: .34,
		height: .75,
		canopy: "#7fae4a",
		cover: .7
	},
	pumpkin: {
		soil: "tilled",
		row: 1,
		gap: .9,
		height: .45,
		canopy: "#4f8a3a",
		cover: .95
	},
	melon: {
		soil: "tilled",
		row: 1,
		gap: .8,
		height: .36,
		canopy: "#5b9440",
		cover: .95
	},
	strawberry: {
		soil: "tilled",
		row: .5,
		gap: .34,
		height: .2,
		canopy: "#4f8f3c",
		cover: .8
	},
	sunflower: {
		soil: "tilled",
		row: .8,
		gap: .5,
		height: 1.9,
		canopy: "#e2b92e",
		cover: .65
	},
	tulip: {
		soil: "tilled",
		row: .4,
		gap: .2,
		height: .46,
		canopy: "#c7856e",
		cover: .7,
		blooms: [
			"#f0485e",
			"#f7c948",
			"#f59ac0",
			"#fbf3e4",
			"#b36ad8"
		]
	},
	lavender: {
		soil: "tilled",
		row: .8,
		gap: .6,
		height: .62,
		canopy: "#9580cc",
		cover: .95
	},
	herb: {
		soil: "tilled",
		row: .5,
		gap: .34,
		height: .34,
		canopy: "#5e9a46",
		cover: .85
	}
}))();
var co = (() => ({
	tilled: {
		color: "#523a29",
		accent: "#86654a",
		furrow: .1,
		crack: 0,
		wet: .2,
		weeds: 0,
		water: !1
	},
	watered: {
		color: "#38281c",
		accent: "#5e4431",
		furrow: .09,
		crack: 0,
		wet: 1,
		weeds: 0,
		water: !1
	},
	dry: {
		color: "#94785a",
		accent: "#bfa482",
		furrow: .045,
		crack: 1,
		wet: 0,
		weeds: 0,
		water: !1
	},
	paddy: {
		color: "#43382a",
		accent: "#65563f",
		furrow: .04,
		crack: 0,
		wet: 1,
		weeds: 0,
		water: !0
	},
	fallow: {
		color: "#65503a",
		accent: "#8f7654",
		furrow: .03,
		crack: .25,
		wet: 0,
		weeds: 1,
		water: !1
	}
}))();
var mo = (() => new Set(["none", ...Object.keys(so)]))();
var ho = (() => new Set(Object.keys(co)))();
var go = (() => [
	"sprout",
	"young",
	"ripe"
])();
var _o = (() => new Set([
	"ridge",
	"wood",
	"none"
]))();
var vo = (() => ({
	"pumpkin-bed": "pumpkin",
	"carrot-bed": "carrot",
	"corn-bed": "corn",
	"wheat-bed": "wheat",
	"tomato-bed": "tomato",
	"turnip-bed": "cabbage",
	turnip: "cabbage",
	flowers: "tulip",
	flower: "tulip",
	sprout: "lettuce",
	sprouts: "lettuce",
	bare: "none"
}))();
var yo = (() => ({
	seedling: "sprout",
	sprouts: "sprout",
	growing: "young",
	grown: "ripe",
	mature: "ripe"
}))();
var bo = (() => ((e) => typeof e == "string" ? e.trim().toLowerCase() : void 0))();
function xo(e) {
	let t = bo(e);
	return t ? mo.has(t) ? {
		crop: t,
		sprout: !1
	} : {
		crop: vo[t] ?? "none",
		sprout: t.startsWith("sprout")
	} : {
		crop: "none",
		sprout: !1
	};
}
function So(e) {
	if (typeof e == "number" && Number.isFinite(e)) return go[Math.max(0, Math.min(2, Math.round(e)))];
	let t = bo(e);
	if (t) return go.includes(t) ? t : yo[t];
}
function Co(e = 0) {
	return (Math.round(e / (Math.PI / 2)) % 2 + 2) % 2 == 1 ? "z" : "x";
}
function wo(e, t) {
	let n = e && typeof e == "object" ? e : {}, { crop: r, sprout: i } = xo(n.crop ?? n.kind), a = bo(n.soil), o = bo(n.rows), s = bo(n.edge);
	return {
		crop: r,
		soil: a && ho.has(a) ? a : r === "none" ? "tilled" : so[r].soil,
		stage: So(n.stage) ?? (i ? "sprout" : "ripe"),
		rows: o === "x" || o === "z" ? o : Co(t),
		edge: s && _o.has(s) ? s : "ridge"
	};
}
function Yy(e) {
	return n$3(e);
}
var ab = (() => "gaesup.building")();
function ub(e = {}) {
	let t = e.id ?? ab, n = e.gridExtensionId ?? "building.square", r = e.placementExtensionId ?? "building.placement", i = e.saveExtensionId ?? "building", o = e.storeServiceId ?? "building.store";
	return {
		id: t,
		name: "GaeSup Building",
		version: "0.1.0",
		runtime: "client",
		capabilities: [
			"building",
			"grid",
			"placement"
		],
		setup: (e) => {
			let s = e.services.get(zr) ?? Br;
			e.grid.register(n, G$3, t), e.placement.register(r, {
				adapter: wn$1,
				createEngine: Pn$1,
				toEntries: Nn$1,
				blockToEntry: An$1,
				tileToEntry: Dn,
				wallToEntry: On
			}, t), e.save.register(i, {
				key: i,
				serialize: () => s.getState().serialize(),
				hydrate: (e) => s.getState().hydrate(e),
				prepareHydrate: (e) => s.getState().prepareHydrate(e),
				owned: !0,
				revision: e$3(() => Cr(s.getState())),
				reset: () => s.setState((e) => kr(e, {
					...s.getInitialState(),
					spatialIndex: new xr(),
					initialized: !1
				}))
			}, t), e.services.register(o, {
				useStore: s,
				getState: s.getState,
				setState: s.setState
			}, t), e.events.emit("building:ready", {
				pluginId: t,
				gridExtensionId: n,
				placementExtensionId: r,
				saveExtensionId: i,
				storeServiceId: o
			});
		},
		dispose(e) {
			e.grid.remove(n), e.placement.remove(r), e.save.remove(i), e.services.remove(o);
		}
	};
}
var r$3 = (() => [
	{
		id: "starter-accessory-ring",
		name: "스타터 반지",
		kind: "characterPart",
		slot: "accessory",
		tags: [
			"starter",
			"accessory",
			"placeholder"
		],
		colors: { primary: "#f3d35f" },
		metadata: {
			placeholder: !0,
			attachment: {
				socket: "face",
				position: [
					.36,
					-.08,
					.1
				],
				rotation: [
					1.5707963267948966,
					0,
					0
				],
				scale: [
					1,
					1,
					1
				]
			}
		}
	},
	{
		id: "wall-soft-brick",
		name: "부드러운 벽돌 벽",
		kind: "wall",
		tags: [
			"building",
			"wall",
			"brick"
		],
		colors: { primary: "#b8795f" },
		metadata: {
			material: "STANDARD",
			roughness: .72
		}
	},
	{
		id: "tile-warm-wood",
		name: "따뜻한 나무 바닥",
		kind: "tile",
		tags: [
			"building",
			"tile",
			"wood"
		],
		colors: { primary: "#8b5a35" },
		metadata: {
			material: "STANDARD",
			roughness: .58
		}
	},
	{
		id: "material-glass-blue",
		name: "파란 유리",
		kind: "material",
		tags: [
			"building",
			"material",
			"glass"
		],
		colors: { primary: "#9bd7ff" },
		metadata: {
			material: "GLASS",
			opacity: .45,
			transparent: !0,
			roughness: .1
		}
	},
	{
		id: "prop-door-basic",
		name: "문",
		kind: "object3d",
		url: "gltf/props/door.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"door",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-window-basic",
		name: "창문",
		kind: "object3d",
		url: "gltf/props/window.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"window",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-fence-basic",
		name: "울타리",
		kind: "object3d",
		url: "gltf/props/fence.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"fence",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-lamp-basic",
		name: "조명",
		kind: "object3d",
		url: "gltf/props/lamp.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"lamp",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-chair-basic",
		name: "의자",
		kind: "object3d",
		url: "gltf/props/chair.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"chair",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-table-basic",
		name: "탁자",
		kind: "object3d",
		url: "gltf/props/table.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"table",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-bed-basic",
		name: "침대",
		kind: "object3d",
		url: "gltf/props/bed.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"bed",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-storage-basic",
		name: "수납장",
		kind: "object3d",
		url: "gltf/props/storage.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"storage",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-mailbox-basic",
		name: "우편함",
		kind: "object3d",
		url: "gltf/props/mailbox.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"mailbox",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-crafting-basic",
		name: "작업대",
		kind: "object3d",
		url: "gltf/props/crafting.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"crafting",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	},
	{
		id: "prop-shop-stall-basic",
		name: "상점 가판대",
		kind: "object3d",
		url: "gltf/props/shop-stall.glb",
		tags: [
			"starter",
			"building",
			"prop",
			"shop",
			"cc0"
		],
		metadata: {
			source: "Poly Pizza",
			license: "CC0"
		}
	}
])();
var i$3 = (() => ((e) => {
	let t = {};
	for (let n of e) t[n.id] = { ...n };
	return t;
}))();
var a$2 = (() => ((e, t) => t ? e.filter((e) => !(t.kind && e.kind !== t.kind || t.slot && e.slot !== t.slot || t.tag && !e.tags?.includes(t.tag))) : e))();
var o$3 = (() => i$3(r$3))();
var s$3 = (() => ({
	state: "seed",
	origin: "seed",
	assetCount: r$3.length,
	loadedAt: null,
	error: null,
	fallbackReason: null
}))();
function c$3(e, t) {
	return t ? {
		...e,
		query: { ...t }
	} : e;
}
function l$2() {
	let e = null;
	return create((t, n) => ({
		records: o$3,
		ids: r$3.map((e) => e.id),
		isLoading: !1,
		error: null,
		catalogStatus: s$3,
		selectedId: null,
		filter: {},
		setFilter: (e) => t({ filter: { ...e } }),
		selectAsset: (e) => t({ selectedId: e }),
		registerAssets: (e) => t((t) => {
			let n = { ...t.records }, r = new Set(t.ids);
			for (let t of e) n[t.id] = { ...t }, r.add(t.id);
			return {
				records: n,
				ids: Array.from(r)
			};
		}),
		loadAssets: async (i, a) => {
			let o = Symbol();
			e = o, t({
				isLoading: !0,
				error: null,
				catalogStatus: c$3({
					state: "loading",
					origin: "source",
					assetCount: n().ids.length,
					loadedAt: null,
					error: null,
					fallbackReason: null
				}, a)
			});
			try {
				let s = await i.listAssets(a);
				if (e !== o) return;
				if (s.length > 0) {
					n().registerAssets(s), t({
						isLoading: !1,
						catalogStatus: c$3({
							state: "loaded",
							origin: "source",
							assetCount: s.length,
							loadedAt: Date.now(),
							error: null,
							fallbackReason: null
						}, a)
					});
					return;
				}
				n().registerAssets(r$3), t({
					isLoading: !1,
					catalogStatus: c$3({
						state: "fallback",
						origin: "seed",
						assetCount: r$3.length,
						loadedAt: Date.now(),
						error: null,
						fallbackReason: "empty-source"
					}, a)
				});
			} catch (i) {
				if (e !== o) return;
				let s = i instanceof Error ? i.message : "Failed to load assets";
				n().registerAssets(r$3), t({
					isLoading: !1,
					error: s,
					catalogStatus: c$3({
						state: "fallback",
						origin: "seed",
						assetCount: r$3.length,
						loadedAt: Date.now(),
						error: s,
						fallbackReason: s
					}, a)
				});
			}
		},
		getAsset: (e) => n().records[e],
		listAssets: (e) => {
			let t = n();
			return a$2(t.ids.map((e) => t.records[e]).filter((e) => !!e), e);
		},
		resetAssets: () => {
			e = null, t({
				records: o$3,
				ids: r$3.map((e) => e.id),
				isLoading: !1,
				error: null,
				catalogStatus: s$3,
				selectedId: null,
				filter: {}
			});
		}
	}));
}
var e$2 = (() => ((e) => typeof e == "object" && !!e && !Array.isArray(e)))();
var t$3 = (() => ((e) => typeof e == "string" && e.trim().length > 0))();
var e$1 = (() => ((e) => typeof e == "string" || typeof e == "boolean" || typeof e == "number" && Number.isFinite(e)))();
function t$2(e, t) {
	if (!e || typeof e != "object" || Array.isArray(e) || Object.values(e).some((e) => !t(e))) throw TypeError("Invalid gameplay event snapshot");
	return Object.assign(Object.create(null), Object.fromEntries(Object.entries(e)));
}
function n$1(n) {
	return {
		executedAt: t$2(n.executedAt, (e) => typeof e == "number" && Number.isFinite(e) && e >= 0),
		flags: t$2(n.flags, e$1)
	};
}
function r$2(e) {
	if (e == null) return n$1({
		executedAt: {},
		flags: {}
	});
	if (typeof e != "object" || e.version !== 1) throw TypeError("Invalid gameplay event snapshot");
	return n$1(e);
}
var i$2 = (() => class {
	constructor(e, t, n, r, i) {
		this.blueprint = e, this.trigger = t, this.ownedState = n, this.now = r, this.signal = i, this.finished = !1;
	}
	get state() {
		return this.protectedState ??= l$1(this.ownedState, () => this.isCurrent());
	}
	isCurrent() {
		return !this.finished && !this.signal.aborted;
	}
	finish() {
		this.finished = !0;
	}
	setFlag(t, n) {
		return !this.isCurrent() || !e$1(n) ? !1 : (t === "__proto__" ? Object.defineProperty(this.ownedState.flags, t, {
			value: n,
			enumerable: !0,
			configurable: !0,
			writable: !0
		}) : this.ownedState.flags[t] = n, !0);
	}
})();
var o$2 = (() => Symbol("cancelled-gameplay"))();
function s$2(e) {
	return e !== null && (typeof e == "object" || typeof e == "function") && typeof e.then == "function";
}
function c$2(e, t) {
	return new Promise((n, r) => {
		let i = () => {
			t.removeEventListener("abort", i), n(o$2);
		};
		t.addEventListener("abort", i, { once: !0 }), Promise.resolve(e).then((e) => {
			t.removeEventListener("abort", i), n(t.aborted ? o$2 : e);
		}, (e) => {
			t.removeEventListener("abort", i), t.aborted ? n(o$2) : r(e);
		}), t.aborted && i();
	});
}
function l$1(e, t) {
	let n = (e) => new Proxy(e, {
		set: (e, n, r) => !t() || Reflect.set(e, n, r),
		deleteProperty: (e, n) => !t() || Reflect.deleteProperty(e, n),
		defineProperty: (e, n, r) => !t() || Reflect.defineProperty(e, n, r),
		setPrototypeOf: () => !1
	}), r = new Map();
	return new Proxy(n(e), { get: (e, t) => {
		let i = Reflect.get(e, t);
		if ((t === "flags" || t === "executedAt") && typeof i == "object" && i) {
			let e = r.get(t);
			return e?.target !== i && (e = {
				target: i,
				value: n(i)
			}, r.set(t, e)), e.value;
		}
		return i;
	} });
}
var u$2 = (() => class {
	constructor() {
		this.conditions = new Map(), this.actions = new Map();
	}
	registerCondition(e, t) {
		this.conditions.set(e, (e, n) => !(n.isCurrent ? !n.isCurrent() : n.signal?.aborted) && t(e, n));
	}
	registerAction(e, t) {
		this.actions.set(e, (e, n) => {
			if (!(n.isCurrent ? !n.isCurrent() : n.signal?.aborted)) return t(e, n);
		});
	}
	getCondition(e) {
		return this.conditions.get(e);
	}
	getAction(e) {
		return this.actions.get(e);
	}
})();
var d$3 = (() => null)();
var f$4 = (() => null)();
function m$2(e, t) {
	e.registerAction("showDialog", (e) => {
		t.showDialog(e.dialogTreeId, e.npcId);
	}), e.registerAction("toast", (e) => {
		t.notify(e.kind ?? "info", e.text);
	});
}
function h$3(t = d$3?.() ?? null) {
	let n = new u$2();
	return n.registerCondition("always", () => !0), n.registerCondition("flagEquals", (e, t) => t.state.flags[e.key] === e.value), n.registerCondition("custom", () => !1), n.registerAction("setFlag", (t, n) => {
		e$1(t.value) && (n.setFlag ? n.setFlag(t.key, t.value) : n.state.flags[t.key] = t.value);
	}), n.registerAction("emit", (e) => {
		t?.emit?.(e.eventName, e.payload);
	}), n.registerAction("custom", () => void 0), t && m$2(n, t), n;
}
function g$3() {
	return f$4 ||= h$3(), f$4;
}
var _$2 = (() => ({
	executedAt: {},
	flags: {}
}))();
var v$3 = (() => ((e, t) => {
	if (e.type !== t.type) return !1;
	switch (e.type) {
		case "manual": return e.key === t.key;
		case "interaction": return e.targetId === t.targetId && (e.action === void 0 || e.action === t.action);
		case "enterArea": return e.areaId === t.areaId;
		case "timeChanged": return e.hour === void 0 || e.hour === t.hour;
		case "custom": return e.key === t.key;
		default: return e;
	}
}))();
var y$3 = (() => class {
	constructor(e = {}) {
		this.active = !0, this.generation = new AbortController(), this.pending = new Map(), this.blueprints = [...e.blueprints ?? []], this.registry = e.registry ?? g$3(), this.now = e.now ?? (() => Date.now()), this.state = e.state ?? {
			executedAt: Object.assign(Object.create(null), _$2.executedAt),
			flags: Object.assign(Object.create(null), _$2.flags)
		};
	}
	setBlueprints(e) {
		this.invalidate(), this.blueprints = [...e];
	}
	getBlueprints() {
		return [...this.blueprints];
	}
	suspend() {
		this.active = !1, this.invalidate();
	}
	invalidate() {
		this.generation.abort(), this.generation = new AbortController(), this.pending.clear();
	}
	resume() {
		this.active = !0;
	}
	serialize() {
		return {
			version: 1,
			...n$1(this.state)
		};
	}
	revision() {
		let e = 3735928559, t = 1103547991, n = (n) => {
			for (let r = 0; r < n.length; r++) {
				let i = n.charCodeAt(r);
				e = Math.imul(e ^ i, 2654435761), t = Math.imul(t ^ i, 1597334677);
			}
		};
		for (let [e, t] of [["e", this.state.executedAt], ["f", this.state.flags]]) {
			n(e);
			for (let e of Object.keys(t)) {
				let r = t[e];
				n(`\u0000${e}\u0001${typeof r}:${String(r)}`);
			}
		}
		return e = Math.imul(e ^ e >>> 16, 2246822507) ^ Math.imul(t ^ t >>> 13, 3266489909), t = Math.imul(t ^ t >>> 16, 2246822507) ^ Math.imul(e ^ e >>> 13, 3266489909), 4294967296 * (2097151 & t) + (e >>> 0);
	}
	prepareHydrate(e) {
		let t = r$2(e);
		return () => {
			this.invalidate();
			let e = n$1(t);
			this.state.executedAt = e.executedAt, this.state.flags = e.flags;
		};
	}
	hydrate(e) {
		this.prepareHydrate(e)();
	}
	async dispatch(e) {
		let t = [], n = this.generation.signal;
		for (let r of this.blueprints) {
			if (!this.active || n.aborted) break;
			if (r.enabled === !1 || !v$3(r.trigger, e)) continue;
			let i = this.executeBlueprint(r, e, n);
			t.push(s$2(i) ? await i : i);
		}
		return t;
	}
	async preview(e, t) {
		let r = this.now(), a = this.policySkip(e, r);
		if (a) return {
			blueprintId: e.id,
			actionCount: 0,
			skipped: a
		};
		let o = new i$2(e, t, n$1(this.state), r, new AbortController().signal);
		try {
			for (let t of e.conditions ?? []) {
				let n = this.registry.getCondition(t.type);
				if (!(n && await n(t, o))) return {
					blueprintId: e.id,
					actionCount: 0,
					skipped: `condition:${t.type}`
				};
			}
		} finally {
			o.finish();
		}
		return {
			blueprintId: e.id,
			actionCount: e.actions.filter((e) => this.registry.getAction(e.type)).length
		};
	}
	policySkip(e, t) {
		let n = Object.hasOwn(this.state.executedAt, e.id) ? this.state.executedAt[e.id] : void 0, r = e.policy ?? {};
		if (r.run === "once" && n !== void 0) return "already-executed";
		if (r.cooldownMs !== void 0 && n !== void 0 && t - n < r.cooldownMs) return "cooldown";
		if (r.requiresServer) return "requires-server";
	}
	executeBlueprint(e, t, n) {
		let r = this.now(), a = e.policy ?? {}, l = this.policySkip(e, r);
		if (l) return {
			blueprintId: e.id,
			actionCount: 0,
			skipped: l
		};
		let u = a.run === "once" || a.cooldownMs !== void 0;
		if (u && this.pending.has(e.id)) return {
			blueprintId: e.id,
			actionCount: 0,
			skipped: "in-flight"
		};
		let d = u ? Symbol(e.id) : void 0;
		d && this.pending.set(e.id, d);
		let f = 0, p = new i$2(e, t, this.state, r, n), m = () => ({
			blueprintId: e.id,
			actionCount: f,
			skipped: "cancelled"
		}), h = () => {
			p.finish(), d && this.pending.get(e.id) === d && this.pending.delete(e.id);
		};
		try {
			let t = e.conditions ?? [], i = 0, a = 0, l = () => {
				for (; i < t.length;) {
					if (n.aborted) return m();
					let r = t[i++], a = this.registry.getCondition(r.type), o = a ? a(r, p) : !1, u = () => ({
						blueprintId: e.id,
						actionCount: 0,
						skipped: `condition:${r.type}`
					});
					if (s$2(o)) return c$2(o, n).then((e) => n.aborted ? m() : e ? l() : u());
					if (n.aborted) return m();
					if (!o) return u();
				}
				for (; a < e.actions.length;) {
					if (n.aborted) return m();
					let t = e.actions[a++], r = this.registry.getAction(t.type);
					if (!r) continue;
					let i = r(t, p);
					if (f += 1, s$2(i)) return c$2(i, n).then((e) => e === o$2 ? m() : l());
				}
				return n.aborted ? m() : (e.id === "__proto__" ? Object.defineProperty(this.state.executedAt, e.id, {
					value: r,
					enumerable: !0,
					configurable: !0,
					writable: !0
				}) : this.state.executedAt[e.id] = r, {
					blueprintId: e.id,
					actionCount: f
				});
			}, u = l();
			return s$2(u) ? Promise.resolve(u).finally(h) : (h(), u);
		} catch (e) {
			throw h(), e;
		}
	}
})();
var f$3 = (() => class {
	constructor(e) {
		this.transitioning = !1, this.tree = e.tree, this.context = e.context ?? {}, this.currentId = e.tree.startId, this.options = e;
	}
	get current() {
		return this.currentId ? this.tree.nodes[this.currentId] ?? null : null;
	}
	isFinished() {
		return this.currentId == null;
	}
	visibleChoices() {
		let e = this.current;
		return e?.choices ? e.choices.filter((e) => !e.condition || this.checkCondition(e.condition)) : [];
	}
	advance() {
		let e = this.current;
		return !e || this.transitioning || this.visibleChoices().length > 0 ? e : this.move(e.effects, e.next);
	}
	choose(e) {
		let t = this.current;
		if (!t?.choices || this.transitioning) return t;
		let n = this.visibleChoices()[e];
		return n ? this.move(n.effects, n.next) : t;
	}
	move(e, t) {
		this.transitioning = !0;
		try {
			if (e) for (let t of e) this.applyEffect(t);
			return this.currentId = t ?? null, this.current;
		} finally {
			this.transitioning = !1;
		}
	}
	checkCondition(e) {
		return e.type === "flagEquals" ? this.context.flags?.[e.key] === e.value : this.options.evaluateCondition?.(e, this.context) ?? !1;
	}
	applyEffect(e) {
		if (e.type === "setFlag") {
			(this.context.flags ??= {})[e.key] = e.value, this.options.onFlag?.(e.key, e.value);
			return;
		}
		this.options.onCustomEffect?.(e, this.context);
	}
})();
function p$3(e) {
	return Array.isArray(e) ? Object.freeze(e.map(p$3)) : typeof e == "object" && e ? Object.freeze(Object.fromEntries(Object.entries(e).map(([e, t]) => [e, p$3(t)]))) : e;
}
var m$1 = (() => ((e) => e$2(e) && t$3(e.id)))();
var h$2 = (() => class {
	constructor(e, t = m$1) {
		this.kind = e, this.isValid = t, this.defs = new Map();
	}
	register(t) {
		if (!m$1(t) || !this.isValid(t)) {
			i$9.warn(`Ignored invalid ${this.kind} definition: ${String(t?.id)}`);
			return;
		}
		let n = this.defs.get(t.id);
		n ? JSON.stringify(n) !== JSON.stringify(t) && i$9.warn(`Ignored a second ${this.kind} definition for ${t.id}; the first one stays`) : this.defs.set(t.id, p$3(t));
	}
	registerAll(e) {
		for (let t of e) this.register(t);
	}
	get(e) {
		return this.defs.get(e);
	}
	require(e) {
		let t = this.defs.get(e);
		if (!t) throw Error(`Unknown ${this.kind}: ${e}`);
		return t;
	}
	all() {
		return Array.from(this.defs.values());
	}
	has(e) {
		return this.defs.has(e);
	}
	clear() {
		this.defs.clear();
	}
})();
var g$2 = (() => (() => new h$2("DialogTreeId")))();
var _$1 = (() => null)();
function v$2() {
	return _$1 ||= g$2(), _$1;
}
function y$2(e = v$2()) {
	return create((t, n) => {
		let r = (e) => t(e ? { node: e } : {
			node: null,
			runner: null,
			npcId: void 0
		});
		return {
			runner: null,
			node: null,
			npcId: void 0,
			start: (n, r = {}) => {
				let i = e.get(n);
				if (!i) return !1;
				let a = new f$3({
					...r,
					tree: i
				});
				return t({
					runner: a,
					node: a.current,
					npcId: r.context?.npcId
				}), !0;
			},
			advance: () => {
				let e = n().runner;
				e && r(e.advance());
			},
			choose: (e) => {
				let t = n().runner;
				t && r(t.choose(e));
			},
			close: () => t({
				runner: null,
				node: null,
				npcId: void 0
			})
		};
	});
}
var b$2 = (() => t$6("dialog"))();
var { useStore: x$2, useStoreApi: S$1 } = (() => a$5("useDialogStore", () => y$2(), () => r()?.dialogStore))();
var w$1 = (() => 0)();
var T = (() => i$6(() => create((e, t) => ({
	toasts: [],
	push: (n) => {
		let r = ++w$1, i = {
			id: r,
			createdAt: Date.now(),
			durationMs: n.durationMs ?? 3500,
			kind: n.kind,
			text: n.text,
			...n.icon ? { icon: n.icon } : {}
		};
		return e({ toasts: [...t().toasts, i] }), r;
	},
	dismiss: (n) => e({ toasts: t().toasts.filter((e) => e.id !== n) }),
	clear: () => e({ toasts: [] })
}))))();
function E$2(e, t, n) {
	return T.getState().push({
		kind: e,
		text: t,
		...n?.icon ? { icon: n.icon } : {},
		...n?.durationMs === void 0 ? {} : { durationMs: n.durationMs }
	});
}
function O$5({ dialogStore: e, emit: t }) {
	return {
		showDialog: (t, n) => {
			e.getState().start(t, n ? { context: { npcId: n } } : void 0);
		},
		notify: (e, t) => {
			E$2(e, t);
		},
		...t ? { emit: t } : {}
	};
}
function d$2(e) {
	return {
		...e,
		...e.offset ? { offset: e.offset.clone() } : {},
		...e.focusTarget ? { focusTarget: e.focusTarget.clone() } : {},
		...e.fixedPosition ? { fixedPosition: e.fixedPosition.clone() } : {},
		...e.smoothing ? { smoothing: { ...e.smoothing } } : {},
		...e.bounds ? { bounds: { ...e.bounds } } : {}
	};
}
function f$2(e) {
	return e instanceof n$4.Vector3 ? e.clone() : Array.isArray(e) ? new n$4.Vector3(e[0], e[1], e[2]) : new n$4.Vector3(e.x, e.y, e.z);
}
function p$2(e, t = {}) {
	return {
		enableFocus: !0,
		focus: !0,
		focusTarget: f$2(e),
		focusDistance: t.focusDistance ?? 4,
		focusLerpSpeed: t.focusLerpSpeed ?? 8,
		fov: t.fov ?? 46,
		enableCollision: t.enableCollision ?? !1
	};
}
var g$1 = (() => ({
	name: "플레이어",
	colors: {
		body: "#ffd9b8",
		hair: "#3a2a1a",
		hat: "#5a8acf",
		top: "#f0e0c8",
		bottom: "#3a4a6a",
		shoes: "#3a2a1a"
	},
	face: "default",
	hair: "short"
}))();
var v$1 = (() => ({
	short: "짧은 머리",
	long: "긴 머리",
	cap: "모자 머리",
	bun: "묶은 머리",
	spiky: "뻗친 머리"
}))();
var y$1 = (() => ({
	default: "기본",
	smile: "미소",
	wink: "윙크",
	sleepy: "졸림",
	surprised: "놀람"
}))();
var b$1 = (() => "player")();
var x$1 = (() => ({
	hat: null,
	top: null,
	bottom: null,
	shoes: null,
	face: null,
	glasses: null,
	weapon: null,
	accessory: null
}))();
var S = (() => (() => ({
	appearance: {
		...g$1,
		colors: { ...g$1.colors }
	},
	outfits: { ...x$1 }
})))();
var C = (() => ((e) => ({
	appearance: {
		...e.appearance,
		colors: { ...e.appearance.colors }
	},
	outfits: { ...e.outfits }
})))();
function w(e) {
	if (!e || typeof e != "object" || Array.isArray(e) || e.appearance !== void 0 && (!e.appearance || typeof e.appearance != "object" || Array.isArray(e.appearance)) || e.appearance?.colors !== void 0 && (!e.appearance.colors || typeof e.appearance.colors != "object" || Array.isArray(e.appearance.colors)) || e.outfits !== void 0 && (!e.outfits || typeof e.outfits != "object" || Array.isArray(e.outfits))) throw TypeError("Invalid character profile");
	let t = {
		appearance: {
			...g$1,
			...e.appearance,
			colors: {
				...g$1.colors,
				...e.appearance?.colors
			}
		},
		outfits: {
			...x$1,
			...e.outfits
		}
	};
	if (typeof t.appearance.name != "string" || !Object.hasOwn(y$1, t.appearance.face) || !Object.hasOwn(v$1, t.appearance.hair) || !Object.values(t.appearance.colors).every((e) => typeof e == "string") || !Object.values(t.outfits).every((e) => e === null || typeof e == "string")) throw TypeError("Invalid character appearance or outfit");
	return t;
}
var T$2 = (() => ((e, t, n) => {
	let r = t ?? e.activeCharacterId, i = n(e.characters[r] ?? S()), a = {
		...e.characters,
		[r]: i
	};
	return r === e.activeCharacterId ? {
		characters: a,
		appearance: i.appearance,
		outfits: i.outfits
	} : { characters: a };
}))();
function E$1() {
	return create((e, t) => {
		let n = S();
		return {
			activeCharacterId: b$1,
			characters: { [b$1]: n },
			appearance: n.appearance,
			outfits: n.outfits,
			setActiveCharacter: (t) => e((e) => {
				let n = e.characters[t] ?? S();
				return {
					activeCharacterId: t,
					characters: {
						...e.characters,
						[t]: n
					},
					appearance: n.appearance,
					outfits: n.outfits
				};
			}),
			removeCharacter: (t) => e((e) => {
				if (!(t in e.characters)) return {};
				let n = { ...e.characters };
				if (delete n[t], t !== e.activeCharacterId) return { characters: n };
				let r = S();
				return n[e.activeCharacterId] = r, {
					characters: n,
					appearance: r.appearance,
					outfits: r.outfits
				};
			}),
			getProfile: (e) => {
				let n = t(), r = n.characters[e ?? n.activeCharacterId];
				return r ? C(r) : S();
			},
			setName: (t, n) => e((e) => T$2(e, n, (e) => ({
				...e,
				appearance: {
					...e.appearance,
					name: t.slice(0, 16) || "플레이어"
				}
			}))),
			setColor: (t, n, r) => e((e) => T$2(e, r, (e) => ({
				...e,
				appearance: {
					...e.appearance,
					colors: {
						...e.appearance.colors,
						[t]: n
					}
				}
			}))),
			setFace: (t, n) => e((e) => T$2(e, n, (e) => ({
				...e,
				appearance: {
					...e.appearance,
					face: t
				}
			}))),
			setHair: (t, n) => e((e) => T$2(e, n, (e) => ({
				...e,
				appearance: {
					...e.appearance,
					hair: t
				}
			}))),
			equipOutfit: (t, n, r) => e((e) => T$2(e, r, (e) => ({
				...e,
				outfits: {
					...e.outfits,
					[t]: n
				}
			}))),
			resetAppearance: (t) => e((e) => {
				if (t !== void 0) return T$2(e, t, () => S());
				let n = S();
				return {
					activeCharacterId: b$1,
					characters: { [b$1]: n },
					appearance: n.appearance,
					outfits: n.outfits
				};
			}),
			getEquippedAssetIds: (e) => {
				let n = t();
				return Object.values(n.characters[e ?? n.activeCharacterId]?.outfits ?? x$1).filter((e) => typeof e == "string" && e.length > 0);
			},
			serialize: () => {
				let e = t(), n = {};
				for (let [t, r] of Object.entries(e.characters)) n[t] = C(r);
				return {
					version: 3,
					activeCharacterId: e.activeCharacterId,
					characters: n
				};
			},
			prepareHydrate: (t) => {
				if (t == null) return () => {};
				if (typeof t != "object" || ![
					1,
					2,
					3
				].includes(t.version)) throw TypeError("Invalid character snapshot");
				if (t.version === 3) {
					if (!t.characters || typeof t.characters != "object" || Array.isArray(t.characters) || typeof t.activeCharacterId != "string" || !t.activeCharacterId.trim()) throw TypeError("Invalid character collection");
					let n = Object.entries(t.characters);
					if (n.length === 0) return () => {};
					let r = Object.fromEntries(n.map(([e, t]) => {
						if (!e.trim()) throw TypeError("Invalid character ID");
						return [e, w(t)];
					})), i = Object.hasOwn(r, t.activeCharacterId) ? t.activeCharacterId : Object.keys(r)[0], a = r[i];
					return () => e({
						activeCharacterId: i,
						characters: r,
						appearance: a.appearance,
						outfits: a.outfits
					});
				}
				let n = w(t);
				return () => e((e) => T$2(e, e.activeCharacterId, () => n));
			},
			hydrate: (e) => t().prepareHydrate(e)()
		};
	});
}
var D$1 = (() => t$6("character"))();
var { useStore: O$4, useStoreApi: k$2 } = (() => a$5("useCharacterStore", E$1, () => r()?.characterStore))();
function j$2(e, t = O$4) {
	let n = t.getState();
	e.face && n.setFace(e.face), e.hair && n.setHair(e.hair), e.colors && Object.entries(e.colors).forEach(([e, t]) => {
		t && n.setColor(e, t);
	}), e.outfits && Object.entries(e.outfits).forEach(([e, t]) => {
		n.equipOutfit(e, t ?? null);
	});
}
var N$3 = (() => "outdoor")();
function P$4(e, t) {
	return t.aborted ? Promise.resolve() : new Promise((n) => {
		let r = () => {
			clearTimeout(i), t.removeEventListener("abort", r), n();
		}, i = setTimeout(r, e);
		t.addEventListener("abort", r, { once: !0 });
	});
}
var F$1 = (() => 220)();
var I$1 = (() => 80)();
var L$1 = (() => 240)();
function R$1() {
	let t = !0, n, r = () => {
		let e = n;
		n = void 0, e?.abort();
	};
	return create((i, a) => ({
		current: N$3,
		pending: null,
		scenes: { [N$3]: {
			id: N$3,
			name: "야외",
			interior: !1
		} },
		transition: {
			progress: 0,
			color: "#000000",
			active: !1
		},
		lastReturnPoint: null,
		registerScene: (e) => i((t) => t.scenes[e.id] ? t : { scenes: {
			...t.scenes,
			[e.id]: e
		} }),
		unregisterScene: (e) => {
			a().pending === e && a().cancelTransition(), i((t) => {
				if (e === "outdoor" || !t.scenes[e]) return t;
				let n = { ...t.scenes };
				return delete n[e], { scenes: n };
			});
		},
		setTransition: (e) => i((t) => ({ transition: {
			...t.transition,
			...e
		} })),
		setReturnPoint: (e) => i({ lastReturnPoint: e }),
		cancelTransition: () => {
			r(), i((e) => !e.pending && !e.transition.active ? e : {
				pending: null,
				transition: {
					...e.transition,
					active: !1,
					progress: 0
				}
			});
		},
		suspendTransitions: () => {
			t = !1, a().cancelTransition();
		},
		resumeTransitions: () => {
			t = !0;
		},
		goTo: async (r, o) => {
			let s = a();
			if (!t || o?.signal?.aborted || s.pending || r === s.current && !o?.entry) return;
			let c = s.scenes[r];
			if (!c) {
				i$9.warn(`[scene] Unknown scene "${r}". Did you forget to register it?`);
				return;
			}
			let l = c.interior ?? !1 ? "#0d0d10" : "#f5f5f5", u = new AbortController();
			n = u;
			let d = () => t && n === u && !u.signal.aborted, f = () => {
				n === u && a().cancelTransition();
			};
			o?.signal?.addEventListener("abort", f, { once: !0 });
			let p = async (e, t) => {
				let n = performance.now();
				for (; d();) {
					let r = Math.min(1, (performance.now() - n) / e);
					if (a().setTransition({ progress: t ? 1 - r : r }), r >= 1 || !d()) break;
					await P$4(16, u.signal);
				}
			};
			try {
				if (i({
					pending: r,
					transition: {
						active: !0,
						color: l,
						progress: 0
					}
				}), await p(F$1, !1), !d() || (i({
					current: r,
					...o?.saveReturn ? { lastReturnPoint: o.saveReturn } : {}
				}), !d()) || (o?.onEntered?.(o.entry ?? c.entry), !d())) return;
				await P$4(I$1, u.signal), d() && await p(L$1, !0);
			} finally {
				o?.signal?.removeEventListener("abort", f), n === u && (n = void 0, i({
					pending: null,
					transition: {
						active: !1,
						color: l,
						progress: 0
					}
				}));
			}
		},
		serialize: () => ({
			version: 1,
			current: a().current
		}),
		prepareHydrate: (e) => {
			if (e == null) return () => {};
			if (typeof e != "object" || e.version !== 1 || typeof e.current != "string" || !e.current.trim()) throw TypeError("Invalid scene snapshot");
			let t = e.current;
			return Object.hasOwn(a().scenes, t) ? () => {
				r(), i((e) => ({
					current: t,
					pending: null,
					transition: {
						...e.transition,
						active: !1,
						progress: 0
					}
				}));
			} : () => {};
		},
		hydrate: (e) => a().prepareHydrate(e)()
	}));
}
var z$1 = (() => t$6("scene"))();
var { useStore: B$1, useStoreApi: V$1 } = (() => a$5("useSceneStore", R$1, () => r()?.sceneStore))();
function H$2(e) {
	return e instanceof n$4.Vector3 ? e.clone() : Array.isArray(e) ? new n$4.Vector3(e[0], e[1], e[2]) : new n$4.Vector3(e.x, e.y, e.z);
}
var U$2 = (() => new WeakMap())();
function W$2(e = {}, t = !0) {
	let n = e.store ?? Le, r = U$2.get(n);
	if (r) return r;
	let i = t, o = 0, l, u = 0, f = 0, m = 0, h = 0, g = 0, _ = {
		play: (t, r = {}) => {
			let a = {
				...e,
				...r,
				store: n
			};
			if (!i || a.signal?.aborted) return h++, {
				finished: Promise.resolve(),
				cancel: () => {},
				state: "cancelled"
			};
			let _ = ++o;
			l?.cancel();
			let v = a.sceneStore ?? B$1, y = a.characterStore ?? O$4, b = a.dialogStore ?? x$2, x = t.map((e) => ({
				...e,
				..."target" in e ? { target: H$2(e.target) } : {},
				..."position" in e ? { position: H$2(e.position) } : {}
			})), S = "playing", C = () => {}, w = () => {}, T = new Promise((e, t) => {
				C = e, w = t;
			});
			T.catch(() => {});
			let E, D, k, A, M, N, P = () => S === "playing" && i && l === W && o === _, F = (e, t = !0) => {
				P() && (t && !D && (D = d$2(n.getState().cameraOption)), k = {
					...n.getState().cameraOption,
					...e
				}, n.getState().replaceCameraOption(k));
			}, I = (e, t) => F(p$2(e, t), t.rememberPrevious !== !1), L = () => {
				let e = D, t = k;
				D = void 0, k = void 0, t && n.getState().cameraOption === t && (e ? n.getState().replaceCameraOption(d$2(e)) : n.getState().setCameraOption({ focus: !1 }));
			}, R = () => {
				let e = N;
				if (N = void 0, !e || !k || n.getState().cameraOption !== k) return;
				let t = { ...n.getState().cameraOption };
				e.offset ? t.offset = e.offset.clone() : delete t.offset, k = t, n.getState().replaceCameraOption(t);
			}, z = () => {
				let e = A, t = M;
				A = void 0, M = void 0, e && t && v.getState().transition === t && v.getState().setTransition(e);
			}, V = (e, t) => {
				if (S !== "playing") return;
				S = e, l === W && (l = void 0), a.signal?.removeEventListener("abort", U);
				let n = t, r = e === "failed";
				for (let t of [
					() => E?.(),
					R,
					z,
					() => {
						(e !== "completed" || a.restoreOnComplete !== !1) && L();
					}
				]) try {
					t();
				} catch (e) {
					r || (n = e), r = !0;
				}
				r ? (S = "failed", g++, w(n)) : (S === "completed" ? m++ : h++, C());
			}, U = () => V("cancelled"), W = {
				finished: T,
				cancel: U,
				get state() {
					return S;
				}
			}, G = (e = 0) => P() ? new Promise((t) => {
				let n = !1, r = () => {
					n || (n = !0, clearTimeout(i), u--, E === r && (E = void 0), t());
				}, i = setTimeout(r, Number.isFinite(e) ? Math.max(0, e) : 0);
				u++, E = r;
			}) : Promise.resolve();
			return !i || a.signal?.aborted || _ !== o ? (V("cancelled"), W) : (l = W, f++, a.signal?.addEventListener("abort", U, { once: !0 }), (async () => {
				for (let e of x) {
					if (!P()) return;
					switch (e.kind) {
						case "closeUp":
						case "lookAt":
							I(e.target, e);
							break;
						case "dolly":
							if (I(e.target, {
								...e,
								...(e.fromDistance ?? e.toDistance) === void 0 ? {} : { focusDistance: e.fromDistance ?? e.toDistance }
							}), e.fromDistance !== void 0 && e.toDistance !== void 0) {
								if (await G(16), !P()) return;
								I(e.target, {
									...e,
									focusDistance: e.toDistance
								}), await G(Math.max(0, (e.durationMs ?? 0) - 16));
								continue;
							}
							break;
						case "orbit": {
							let t = H$2(e.target);
							t.y += e.height ?? 0, t.z += e.radius, I(t, {
								...e,
								focusDistance: e.radius
							});
							break;
						}
						case "expression":
							y.getState().setFace(e.face);
							break;
						case "equip":
							j$2({
								id: "cinematic-equip",
								label: "Cinematic Equip",
								outfits: { [e.slot ?? "weapon"]: e.itemId }
							}, y);
							break;
						case "dialog":
							b.getState().start(e.treeId, { ...e.context ? { context: e.context } : {} });
							break;
						case "teleport":
							a.onTeleport?.(H$2(e.position));
							break;
						case "animation":
							a.onAnimation?.(e.name);
							break;
						case "npcMove":
							a.onNpcMove?.(e.npcId, H$2(e.position));
							break;
						case "event":
							a.onEvent?.(e.name, e.payload);
							break;
						case "restore":
							L();
							break;
						case "fade":
							A ??= { ...v.getState().transition }, M = {
								...v.getState().transition,
								active: !0,
								color: e.color ?? "#000000",
								progress: e.direction === "in" ? 0 : 1
							}, v.setState({ transition: M });
							break;
						case "shake": {
							let t = n.getState().cameraOption.offset;
							N = t ? { offset: t.clone() } : {};
							let r = e.intensity ?? .08;
							F({ offset: new n$4.Vector3(r, 0, -r) });
							break;
						}
						default: return e;
					}
					await G(e.durationMs), P() && e.kind === "shake" && R();
				}
			})().then(() => V("completed"), (e) => V("failed", e)), W);
		},
		cancel: () => l?.cancel(),
		suspend: () => {
			i = !1, o++, l?.cancel();
		},
		resume: () => {
			i = !0;
		},
		getStats: () => ({
			active: i,
			playing: !!l,
			pendingTimers: u,
			started: f,
			completed: m,
			cancelled: h,
			failed: g
		})
	};
	return U$2.set(n, _), _;
}
var ee$1 = (() => "gaesup-save")();
var te = (() => 1)();
var K$3 = (() => "slots")();
var q$3 = (() => ({
	open: 5e3,
	request: 8e3
}))();
var J = (() => ((e, t) => Error(`IndexedDB ${e} did not finish within ${t} ms`)))();
function ne() {
	return new Promise((e, t) => {
		if (typeof indexedDB > "u") {
			t(Error("IndexedDB unavailable"));
			return;
		}
		let n = indexedDB.open(ee$1, te), r = setTimeout(() => t(J("open", q$3.open)), q$3.open);
		n.onupgradeneeded = () => {
			let e = n.result;
			e.objectStoreNames.contains(K$3) || e.createObjectStore(K$3);
		}, n.onsuccess = () => {
			clearTimeout(r), e(n.result);
		}, n.onerror = () => {
			clearTimeout(r), t(n.error);
		};
	});
}
var Y$2 = (() => class {
	async read(e) {
		return await this.withStore("readonly", (t) => t.get(e)) ?? null;
	}
	async write(e, t) {
		await this.withStore("readwrite", (n) => n.put(t, e));
	}
	async list() {
		return (await this.withStore("readonly", (e) => e.getAllKeys())).map(String);
	}
	async remove(e) {
		await this.withStore("readwrite", (t) => t.delete(e));
	}
	connect() {
		let e = this.connection ??= ne().then((t) => (t.onversionchange = () => {
			this.forget(e), t.close();
		}, t.onclose = () => this.forget(e), t), (t) => {
			throw this.forget(e), t;
		});
		return e;
	}
	forget(e) {
		this.connection === e && (this.connection = void 0);
	}
	async withStore(e, t) {
		let n = this.connect(), r = await n;
		return new Promise((i, a) => {
			try {
				let o = r.transaction(K$3, e), s = setTimeout(() => {
					this.forget(n), a(J("request", q$3.request));
					try {
						o.abort();
					} catch {}
				}, q$3.request);
				o.onabort = () => {
					clearTimeout(s), a(o.error ?? Error("Save transaction aborted"));
				};
				let c = t(o.objectStore(K$3));
				o.oncomplete = () => {
					clearTimeout(s), i(c.result);
				};
			} catch (e) {
				this.forget(n), a(e);
			}
		});
	}
})();
var X$2 = (() => "gaesup:save:")();
var Z = (() => class {
	async read(e) {
		let t = localStorage.getItem(X$2 + e);
		return t === null ? null : JSON.parse(t);
	}
	async write(e, t) {
		localStorage.setItem(X$2 + e, JSON.stringify(t));
	}
	async list() {
		let e = [];
		for (let t = 0; t < localStorage.length; t++) {
			let n = localStorage.key(t);
			n && n.startsWith(X$2) && e.push(n.slice(12));
		}
		return e;
	}
	async remove(e) {
		localStorage.removeItem(X$2 + e);
	}
})();
var Q = (() => class {
	constructor(e, t) {
		if (this.adapter = e, !t.trim()) throw TypeError("Save namespace must not be empty");
		this.prefix = `world:${encodeURIComponent(t)}:`;
	}
	read(e) {
		return this.adapter.read(this.prefix + e);
	}
	write(e, t) {
		return this.adapter.write(this.prefix + e, t);
	}
	remove(e) {
		return this.adapter.remove(this.prefix + e);
	}
	async list() {
		return (await this.adapter.list()).filter((e) => e.startsWith(this.prefix)).map((e) => e.slice(this.prefix.length));
	}
})();
var re$1 = (() => class {
	constructor(e) {
		this.bindings = new Map(), this.diagnosticListeners = new Set(), this.restoreGuards = new Set(), this.processing = !1, this.restoring = !1, this.restoreGeneration = 0, this.pendingMutations = new Map(), this.savedDomains = new Map(), this.bindingGeneration = 0, this.adapter = e.adapter, this.reportError = e.report ?? a$7, this.currentVersion = e.currentVersion ?? 1, this.migrations = e.migrations ?? {}, this.defaultSlot = e.defaultSlot ?? "main", e.onDiagnostic && this.diagnosticListeners.add(e.onDiagnostic);
	}
	register(e) {
		if (this.processing) throw Error("Save operation already in progress");
		if (this.bindings.has(e.key)) throw new ae$1(e.key);
		let t = {
			key: e.key,
			serialize: () => e.serialize(),
			hydrate: (t) => e.hydrate(t),
			...e.prepareHydrate ? { prepareHydrate: (t) => e.prepareHydrate(t) } : {},
			...e.owned ? { owned: !0 } : {},
			...e.revision ? { revision: () => e.revision() } : {},
			...e.reset ? { reset: () => e.reset() } : {}
		};
		return this.bindings.set(e.key, t), this.bindingsChanged(), () => {
			if (this.bindings.get(e.key) === t) {
				if (this.processing) throw Error("Save operation already in progress");
				this.bindings.delete(e.key), this.bindingsChanged();
			}
		};
	}
	bindingsChanged() {
		this.cancelPendingLoads(), this.bindingGeneration++, this.savedDomains.clear();
	}
	has(e) {
		return this.bindings.has(e);
	}
	getDefaultSlot() {
		return this.defaultSlot;
	}
	registerRestoreGuard(e) {
		if (this.processing) throw Error("Save operation already in progress");
		let t = () => e();
		return this.restoreGuards.add(t), () => {
			this.restoreGuards.has(t) && this.restoreGuards.delete(t);
		};
	}
	subscribeDiagnostics(e) {
		return this.diagnosticListeners.add(e), () => {
			this.diagnosticListeners.delete(e);
		};
	}
	getBindings() {
		return this.bindings.values();
	}
	createBlob(e = this.defaultSlot) {
		return this.process(() => this.serializeBlob(e));
	}
	serializeBlob(e) {
		return this.envelope(this.serializeDomains(e).domains);
	}
	envelope(e) {
		return {
			version: this.currentVersion,
			savedAt: Date.now(),
			domains: e
		};
	}
	serializeDomains(e, t) {
		let n = {}, r = new Map(), a = [], o = 0;
		for (let [s, c] of this.bindings) {
			let l = c.revision?.(), u = l === void 0 ? void 0 : t?.get(s);
			if (u && u.revision === l) {
				n[s] = u.value, r.set(s, u);
				continue;
			}
			try {
				let e = c.serialize(), t = c.owned ? e : Y$4(e);
				n[s] = t, o++, l !== void 0 && r.set(s, {
					revision: l,
					value: t
				});
			} catch (t) {
				a.push(t), this.reportDiagnostic({
					phase: "serialize",
					key: s,
					slot: e,
					error: t
				});
			}
		}
		if (a.length > 0) throw AggregateError(a, "Save serialization failed");
		return {
			domains: n,
			saved: r,
			serialized: o
		};
	}
	hydrateBlob(e, t = this.defaultSlot) {
		return this.restoreBlob(e, t);
	}
	cancelPendingLoads() {
		this.restoreGeneration++;
	}
	isRestoring() {
		return this.restoring;
	}
	isLoading() {
		return this.loading !== void 0 && this.loading.generation === this.restoreGeneration && !this.loading.signal?.aborted;
	}
	restoreBlob(e, t, n) {
		return this.process(() => {
			let r = ++this.restoreGeneration, i = [], a = [], o = !1;
			this.restoring = !0;
			try {
				o = this.applyBlob(e, t, () => !n?.aborted && r === this.restoreGeneration, i);
			} catch (e) {
				a.push(e);
			} finally {
				this.restoring = !1;
				for (let e of i.reverse()) try {
					e();
				} catch (e) {
					a.push(e), this.reportDiagnostic({
						phase: "hydrate",
						key: "$restore-effects",
						slot: t,
						error: e
					});
				}
			}
			if (a.length === 1) throw a[0];
			if (a.length > 1) throw AggregateError(a, "Save restoration or effect cleanup failed");
			return o;
		});
	}
	applyBlob(e, t, n, r) {
		let a = Y$4(e);
		if (ie$1(a), !Number.isInteger(a.version) || a.version < 1 || a.version > this.currentVersion) throw Error(`Unsupported save version: ${a.version}`);
		for (; a.version < this.currentVersion;) {
			let e = a.version, t = this.migrations[a.version];
			if (!t) throw Error(`Missing save migration: ${a.version}`);
			if (a = t(a), ie$1(a), !Number.isInteger(a.version) || a.version <= e || a.version > this.currentVersion) throw Error(`Invalid save migration: ${e} -> ${a.version}`);
		}
		if (!n()) return !1;
		let o = [], s = [];
		for (let [e, n] of this.bindings) try {
			let t = a.domains[e];
			s.push({
				key: e,
				binding: n,
				apply: (Object.hasOwn(a.domains, e) ? void 0 : n.reset) ?? (n.prepareHydrate ? n.prepareHydrate(t) : () => n.hydrate(t))
			});
		} catch (n) {
			o.push(n), this.reportDiagnostic({
				phase: "hydrate",
				key: e,
				slot: t,
				error: n
			});
		}
		if (o.length > 0) throw AggregateError(o, "Save hydration failed");
		if (!n()) return !1;
		let c = this.serializeBlob(t);
		for (let e of this.restoreGuards) {
			if (!n()) return !1;
			try {
				let t = e();
				if (t !== void 0 && typeof t != "function") throw TypeError("Restore guards must return a synchronous release function or undefined");
				t && r.push(t);
			} catch (e) {
				throw this.reportDiagnostic({
					phase: "hydrate",
					key: "$restore-effects",
					slot: t,
					error: e
				}), e;
			}
		}
		let l = -1;
		for (let e = 0; e < s.length; e++) {
			let { key: r, apply: i } = s[e];
			try {
				if (!n() || (l = e, i(), !n())) throw new $();
			} catch (e) {
				o.push(e), e instanceof $ || this.reportDiagnostic({
					phase: "hydrate",
					key: r,
					slot: t,
					error: e
				});
				for (let e = l; e >= 0; e--) {
					let n = s[e];
					try {
						n.binding.hydrate(c.domains[n.key]);
					} catch (e) {
						o.push(e), this.reportDiagnostic({
							phase: "hydrate",
							operation: "rollback",
							key: n.key,
							slot: t,
							error: e
						});
					}
				}
				if (e instanceof $ && o.length === 1) return !1;
				throw AggregateError(o, o.length > 1 ? "Save hydration failed; rollback incomplete" : "Save hydration failed; previous state restored");
			}
		}
		return n();
	}
	async save(e = this.defaultSlot, t = {}) {
		let n = this.bindingGeneration, r, i = this.process(() => {
			if (!t.skipUnchanged) return this.serializeBlob(e);
			let n = this.savedDomains.get(e), i = this.serializeDomains(e, n);
			if (!(n && i.serialized === 0)) return r = i.saved, this.envelope(i.domains);
		});
		i && await this.enqueueMutation(e, async () => {
			await this.adapter.write(e, i), r && n === this.bindingGeneration && this.savedDomains.set(e, r);
		});
	}
	async load(e = this.defaultSlot, t) {
		if (t?.aborted) return !1;
		if (this.processing) throw Error("Save operation already in progress");
		let n = ++this.restoreGeneration, r = {
			generation: n,
			signal: t
		};
		this.loading = r;
		try {
			let r = this.pendingMutations.get(e);
			if (r && await r, t?.aborted || n !== this.restoreGeneration) return !1;
			let i;
			try {
				i = await this.adapter.read(e);
			} catch (e) {
				if (t?.aborted || n !== this.restoreGeneration) return !1;
				throw e;
			}
			return !i || t?.aborted || n !== this.restoreGeneration ? !1 : this.restoreBlob(i, e, t);
		} finally {
			this.loading === r && (this.loading = void 0);
		}
	}
	async list() {
		return this.adapter.list();
	}
	async remove(e = this.defaultSlot) {
		return this.savedDomains.delete(e), this.enqueueMutation(e, () => (this.savedDomains.delete(e), this.adapter.remove(e)));
	}
	enqueueMutation(e, t) {
		let n = (this.pendingMutations.get(e) ?? Promise.resolve()).then(t), r = () => {
			this.pendingMutations.get(e) === i && this.pendingMutations.delete(e);
		}, i = n.then(r, r);
		return this.pendingMutations.set(e, i), n;
	}
	process(e) {
		if (this.processing) throw Error("Save operation already in progress");
		this.processing = !0;
		try {
			return e();
		} finally {
			this.processing = !1;
		}
	}
	reportDiagnostic(e) {
		this.reportError(e.error, {
			source: `save:${e.phase}`,
			label: `${e.slot}/${e.key}`
		});
		for (let t of this.diagnosticListeners) try {
			t(e);
		} catch (e) {
			this.reportError(e, { source: "save:diagnostic-listener" });
		}
	}
})();
var $ = (() => class extends Error {
	constructor() {
		super("Save restoration was cancelled");
	}
})();
function ie$1(e) {
	if (!e || typeof e != "object" || Array.isArray(e) || !Number.isFinite(e.savedAt) || e.savedAt < 0 || !e.domains || typeof e.domains != "object" || Array.isArray(e.domains)) throw TypeError("Invalid save data envelope");
}
var ae$1 = (() => class extends Error {
	constructor(e) {
		super(`Save domain "${e}" is already registered.`), this.name = "DuplicateSaveDomainBindingError";
	}
})();
function se(e = {}) {
	let t = typeof indexedDB < "u" ? new Y$2() : new Z();
	return new re$1({
		adapter: e.namespace === void 0 ? t : new Q(t, e.namespace),
		defaultSlot: "main",
		currentVersion: 1,
		...e.report ? { report: e.report } : {}
	});
}
var e = (() => (({ center: e, size: t }, n) => Math.abs(n.x - e[0]) <= t[0] / 2 && Math.abs(n.y - e[1]) <= t[1] / 2 && Math.abs(n.z - e[2]) <= t[2] / 2))();
function t$1(t) {
	let n = new Map(), r = new Set();
	return {
		register(e) {
			return n.set(e.id, e), r.delete(e.id), () => {
				n.get(e.id) === e && (n.delete(e.id), r.delete(e.id));
			};
		},
		update(i) {
			for (let a of n.values()) !i || !e(a, i) ? r.delete(a.id) : r.has(a.id) || (r.add(a.id), t(a.id));
		},
		reset() {
			r.clear();
		},
		list: () => [...n.values()]
	};
}
var T$1 = (() => new WeakMap())();
function re(e) {
	let n = new Map(), r = T$1.get(e) ?? new Map();
	return T$1.set(e, r), {
		set: (t, i, a) => {
			if (a) {
				if (n.has(t)) return;
				let a = r.has(i);
				n.set(t, i), r.set(i, (r.get(i) ?? 0) + 1), a || e.updateKeyboard({ [i]: !0 });
			} else {
				let i = n.get(t);
				if (i === void 0) return;
				let a = r.get(i) ?? 0;
				n.delete(t), a <= 1 ? (r.delete(i), e.updateKeyboard({ [i]: !1 })) : r.set(i, a - 1);
			}
		},
		isHeld: (e) => r.has(e),
		release: () => {
			let i = new Set();
			for (let e of n.values()) {
				let t = r.get(e) ?? 0;
				t <= 1 ? (r.delete(e), i.add(e)) : r.set(e, t - 1);
			}
			n.clear();
			for (let n of i) if (!r.has(n)) try {
				e.updateKeyboard({ [n]: !1 });
			} catch (e) {
				i$9.error("Keyboard ownership release failed", e instanceof Error ? e : String(e));
			}
		}
	};
}
var ie = (() => [
	["forward", "w"],
	["backward", "s"],
	["leftward", "a"],
	["rightward", "d"],
	["shift", "shift"],
	["space", "space"],
	["keyZ", "z"],
	["keyR", "r"],
	["keyF", "f"],
	["keyE", "e"],
	["escape", "escape"]
])();
function E(e) {
	if (e === " ") return "space";
	let t = e.toLowerCase();
	return /^key[a-z]$/.test(t) ? t.slice(3) : t === "shiftleft" || t === "shiftright" ? "shift" : t;
}
var D = (() => class {
	constructor(e, t, n = !0, i = () => performance.now()) {
		this.backend = e, this.scope = t, this.now = i, this.actions = new Map(), this.backendHeld = new Set(), this.domHeld = new Map(), this.held = new Set(), this.blocked = new Set(), this.cleanup = [], this.connected = !1, this.generation = 0, this.sequence = 0, this.executions = 0, this.suppressed = 0, this.keyDown = (e) => {
			if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || Ue(e)) return;
			let t = E(e.code || e.key);
			this.domHeld.set(this.scope.eventSource(e) || t, t), this.reconcile("dom");
		}, this.keyUp = (e) => {
			this.domHeld.delete(this.scope.eventSource(e) || E(e.code || e.key)), this.reconcile("dom");
		}, this.blur = () => {
			this.domHeld.clear(), this.blocked = new Set(this.backendHeld), this.held = new Set(this.backendHeld);
		}, this.enabled = n;
	}
	register(e, t) {
		let n = { ...t }, r = this.actions.get(e);
		r || (r = {
			owners: new Set(),
			selected: n,
			lastAt: -Infinity,
			inFlight: !1
		}, this.actions.set(e, r)), r.owners.add(n), r.selected = n;
		let i = () => {
			if (r.owners.delete(n)) {
				if (!r.owners.size) this.actions.get(e) === r && this.actions.delete(e);
				else if (r.selected === n) for (let e of r.owners) r.selected = e;
				this.actions.size || this.disconnect();
			}
		};
		try {
			this.connect();
		} catch (e) {
			throw i(), e;
		}
		return i;
	}
	suspend() {
		this.enabled = !1, this.disconnect();
		for (let e of this.actions.values()) e.lastAt = -Infinity;
	}
	resume() {
		this.enabled = !0, this.connect();
	}
	getStats() {
		return {
			active: this.connected,
			actions: this.actions.size,
			registrations: [...this.actions.values()].reduce((e, t) => e + t.owners.size, 0),
			sequence: this.sequence,
			executions: this.executions,
			suppressed: this.suppressed
		};
	}
	readKeyboard(e) {
		let t = !1;
		for (let [n, r] of ie) {
			let i = !!e[n];
			i !== this.backendHeld.has(r) && (t = !0, i ? this.backendHeld.add(r) : this.backendHeld.delete(r));
		}
		return t;
	}
	connect() {
		if (!this.enabled || this.connected || !this.actions.size) return;
		this.connected = !0;
		let e = ++this.generation, t = (t) => {
			this.connected && this.generation === e ? this.cleanup.push(t) : this.attempt(t);
		}, n = !0;
		try {
			this.readKeyboard(this.backend.getKeyboard()), this.held = new Set(this.backendHeld);
			let r = this.backend.subscribe?.(({ keyboard: t }) => {
				if (!this.connected || this.generation !== e) return;
				let r = this.readKeyboard(t);
				n ? this.held = new Set(this.backendHeld) : r && this.reconcile("backend");
			});
			if (r && t(r), n = !1, !this.connected || this.generation !== e) return;
			t(this.scope.listen("keydown", this.keyDown, !1, 100)), t(this.scope.listen("keyup", this.keyUp, !1, 100)), t(this.scope.onBlur(this.blur));
		} catch (e) {
			throw this.disconnect(), e;
		}
	}
	disconnect() {
		this.connected = !1, this.generation++;
		let e = this.cleanup;
		this.cleanup = [], this.backendHeld.clear(), this.domHeld.clear(), this.held.clear(), this.blocked.clear();
		for (let t of e) this.attempt(t);
	}
	reconcile(e) {
		let t = new Set([...this.backendHeld, ...this.domHeld.values()]), n = new Set([...t].filter((e) => !this.held.has(e) && !this.blocked.has(e)));
		for (let e of this.blocked) t.has(e) || this.blocked.delete(e);
		if (this.held = t, !n.size || !this.connected || !this.scope.isEnabled()) return;
		let r = this.generation;
		for (let [t, i] of [...this.actions]) {
			if (!this.connected || this.generation !== r) break;
			let a = i.selected, o;
			try {
				o = typeof a.key == "function" ? a.key() : a.key;
			} catch (e) {
				this.report(e);
				continue;
			}
			if (!o || !n.has(E(o)) || this.actions.get(t) !== i || !i.owners.has(a)) continue;
			let s = this.now(), c = Math.max(0, a.cooldownMs ?? 0);
			if (i.inFlight || s - i.lastAt < c) {
				this.suppressed++;
				continue;
			}
			let l = i.lastAt;
			i.lastAt = s, i.inFlight = !0;
			try {
				a.execute({
					key: E(o),
					timestamp: s,
					sequence: ++this.sequence,
					source: e
				}) === !1 ? i.lastAt = l : this.executions++;
			} catch (e) {
				this.report(e);
			} finally {
				i.inFlight = !1;
			}
		}
	}
	report(e) {
		i$9.error("World input action failed", e instanceof Error ? e : String(e));
	}
	attempt(e) {
		try {
			e();
		} catch (e) {
			this.report(e);
		}
	}
})();
var ae;
function O$3() {
	return ae ??= new D(N$6(), Je());
}
function oe() {
	return r()?.inputActions ?? O$3();
}
var t = (() => class extends Error {
	constructor(e, t = {}) {
		let n = t.registryName ? `${t.registryName} ` : "", r = t.existingPluginId ? ` by plugin "${t.existingPluginId}"` : "", i = t.pluginId ? ` Plugin "${t.pluginId}" cannot register it.` : "";
		super(`${n}Extension "${e}" is already registered${r}.${i}`), this.name = "DuplicateExtensionError";
	}
})();
var n = (() => class extends Error {
	constructor(e, t) {
		let n = t ? `${t} ` : "";
		super(`${n}Extension "${e}" is not registered.`), this.name = "MissingExtensionError";
	}
})();
var r$1 = (() => class {
	constructor(e = {}) {
		this.entries = new Map(), this.listeners = new Set(), this.name = typeof e == "string" ? e : e.name;
	}
	register(e, n, r) {
		let i = this.entries.get(e);
		if (i) throw new t(e, {
			registryName: this.name,
			existingPluginId: i.pluginId,
			pluginId: r
		});
		let a = r === void 0 ? {
			id: e,
			value: n
		} : {
			id: e,
			value: n,
			pluginId: r
		};
		this.entries.set(e, a), this.notify(e);
	}
	get(e) {
		return this.entries.get(e)?.value;
	}
	require(e) {
		let t = this.entries.get(e)?.value;
		if (t === void 0) throw new n(e, this.name);
		return t;
	}
	has(e) {
		return this.entries.has(e);
	}
	remove(e) {
		let t = this.entries.delete(e);
		return t && this.notify(e), t;
	}
	removeByPlugin(e) {
		let t = 0;
		for (let [n, r] of this.entries) r.pluginId === e && (this.entries.delete(n), t += 1);
		return t && this.notify(null), t;
	}
	list() {
		return Array.from(this.entries.values());
	}
	clear() {
		this.entries.size && (this.entries.clear(), this.notify(null));
	}
	subscribe(e) {
		let t = (t) => e(t);
		return this.listeners.add(t), () => {
			this.listeners.delete(t);
		};
	}
	notify(e) {
		for (let t of [...this.listeners]) if (this.listeners.has(t)) try {
			t(e);
		} catch (e) {
			console.error("Extension registry subscriber failed", e);
		}
	}
})();
var i$1 = (() => ({
	debug: () => void 0,
	info: () => void 0,
	warn: () => void 0,
	error: () => void 0
}))();
function a$1(e = {}) {
	return {
		debug: e.debug ?? i$1.debug,
		info: e.info ?? i$1.info,
		warn: e.warn ?? i$1.warn,
		error: e.error ?? i$1.error
	};
}
function o$1(t, n = {}) {
	return {
		plugins: t,
		events: new t$5(n.report),
		logger: a$1(n.logger),
		grid: new r$1("grid"),
		placement: new r$1("placement"),
		assets: new r$1("assets"),
		rendering: new r$1("rendering"),
		input: new r$1("input"),
		interactions: new r$1("interactions"),
		npc: new r$1("npc"),
		blueprints: new r$1("blueprints"),
		editor: new r$1("editor"),
		save: new r$1("save"),
		services: new r$1("services"),
		systems: new r$1("systems"),
		components: new r$1("components")
	};
}
var s$1 = (() => class extends Error {
	constructor(e) {
		super(`Plugin "${e}" is already registered.`), this.name = "DuplicatePluginError";
	}
})();
var c$1 = (() => class extends Error {
	constructor(e, t, n = "*") {
		super(`Plugin "${e}" depends on missing plugin "${t}" (${n}).`), this.name = "MissingPluginDependencyError";
	}
})();
var l = (() => class extends Error {
	constructor(e, t, n, r) {
		super(`Plugin "${e}" depends on "${t}" ${r}, but version "${n}" is registered.`), this.name = "PluginVersionMismatchError";
	}
})();
var u$1 = (() => class extends Error {
	constructor(e, t) {
		super(`Plugin "${e}" has an invalid manifest: ${t}`), this.name = "PluginManifestValidationError";
	}
})();
var d$1 = (() => class extends Error {
	constructor(e) {
		super(`Circular plugin dependency detected while setting up "${e}".`), this.name = "CircularPluginDependencyError";
	}
})();
var f$1 = (() => class {
	constructor(e = {}) {
		this.records = new Map(), this.setupTasks = new Map(), this.setupOrder = [], this.lifecycleListeners = new Set(), this.options = e, this.context = o$1(this, e);
	}
	register(e) {
		if (this.records.has(e.id)) throw new s$1(e.id);
		this.records.set(e.id, {
			plugin: e,
			manifest: this.toManifest(e),
			status: "registered"
		});
	}
	async use(e) {
		this.register(e), await this.setup(e.id);
	}
	async setupAll() {
		for (let e of this.records.keys()) await this.setup(e);
		this.reportCapabilityDiagnostics();
	}
	async setup(e) {
		await this.setupWithTask(e, new Set());
	}
	async dispose(e) {
		let t = this.records.get(e);
		if (t && t.status !== "disposed") {
			t.status = "disposing";
			try {
				await t.plugin.dispose?.(this.context), t.status = "disposed";
			} catch (e) {
				throw t.status = "failed", t.error = e, e;
			} finally {
				this.removePluginExtensions(e), this.removeFromSetupOrder(e), t.status === "disposed" && this.notifyLifecycle("dispose", e);
			}
		}
	}
	async disposeAll() {
		let e = Array.from(this.setupOrder).reverse(), t = [];
		for (let n of e) try {
			await this.dispose(n);
		} catch (e) {
			t.push(e);
		}
		if (t.length === 1) throw t[0];
		if (t.length > 1) throw AggregateError(t, "Plugin disposal failed");
	}
	onLifecycle(e) {
		return this.lifecycleListeners.add(e), () => {
			this.lifecycleListeners.delete(e);
		};
	}
	has(e) {
		return this.records.has(e);
	}
	get(e) {
		return this.records.get(e);
	}
	list() {
		return Array.from(this.records.values());
	}
	status(e) {
		return this.records.get(e)?.status;
	}
	getDiagnostics() {
		return this.collectCapabilityDiagnostics();
	}
	async setupWithTask(e, t) {
		let n = this.records.get(e);
		if (!n || n.status === "ready") return;
		if (t.has(e)) throw new d$1(e);
		let r = this.setupTasks.get(e);
		if (r) {
			await r;
			return;
		}
		let i = this.setupInternal(e, t).finally(() => {
			this.setupTasks.delete(e);
		});
		this.setupTasks.set(e, i), await i;
	}
	async setupInternal(e, t) {
		let n = this.records.get(e);
		if (n && n.status !== "ready") {
			if (n.status === "setting-up") throw new d$1(e);
			this.validateManifest(n.manifest), t.add(e);
			for (let r of this.toDependencyDeclarations(n.plugin.dependencies)) {
				let n = this.records.get(r.id), i = r.version ?? "*";
				if (!n) throw new c$1(e, r.id, i);
				this.validateDependencyVersion(e, r.id, n.manifest.version, i), await this.setupWithTask(r.id, t);
			}
			for (let r of this.toDependencyDeclarations(n.plugin.optionalDependencies)) {
				let n = this.records.get(r.id);
				n && (this.validateDependencyVersion(e, r.id, n.manifest.version, r.version ?? "*"), await this.setupWithTask(r.id, t));
			}
			n.status = "setting-up";
			try {
				await n.plugin.setup(this.context), n.status = "ready", this.setupOrder.includes(e) || this.setupOrder.push(e), this.notifyLifecycle("setup", e);
			} catch (e) {
				throw n.status = "failed", n.error = e, e;
			} finally {
				t.delete(e);
			}
		}
	}
	toManifest(e) {
		let t = {
			id: e.id,
			name: e.name,
			version: e.version,
			runtime: e.runtime ?? "client",
			capabilities: e.capabilities ?? []
		}, n = this.toDependencyRecord(e.dependencies), r = this.toDependencyRecord(e.optionalDependencies);
		return n && (t.dependencies = n), r && (t.optionalDependencies = r), t;
	}
	toDependencyRecord(e) {
		if (e && e.length !== 0) return Object.fromEntries(this.toDependencyDeclarations(e).map((e) => [e.id, e.version ?? "*"]));
	}
	toDependencyDeclarations(e) {
		return e ? e.map((e) => typeof e == "string" ? {
			id: e,
			version: "*"
		} : e.version === void 0 ? {
			id: e.id,
			version: "*"
		} : {
			id: e.id,
			version: e.version
		}) : [];
	}
	validateManifest(e) {
		if (!e.id.trim()) throw new u$1(e.id || "<empty>", "id must be a non-empty string.");
		if (!e.name.trim()) throw new u$1(e.id, "name must be a non-empty string.");
		if (!m(e.version)) throw new u$1(e.id, `version "${e.version}" must be semver.`);
		for (let [t, n] of Object.entries(e.dependencies ?? {})) {
			if (!t.trim()) throw new u$1(e.id, "dependency id must be non-empty.");
			if (!h$1(n)) throw new u$1(e.id, `dependency "${t}" has unsupported version range "${n}".`);
		}
		for (let [t, n] of Object.entries(e.optionalDependencies ?? {})) {
			if (!t.trim()) throw new u$1(e.id, "optional dependency id must be non-empty.");
			if (!h$1(n)) throw new u$1(e.id, `optional dependency "${t}" has unsupported version range "${n}".`);
		}
	}
	validateDependencyVersion(e, t, n, r) {
		if (!g(n, r)) throw new l(e, t, n, r);
	}
	reportCapabilityDiagnostics() {
		for (let e of this.collectCapabilityDiagnostics()) this.context.logger.warn(e.message, e);
	}
	collectCapabilityDiagnostics() {
		let e = [], t = this.collectCapabilityOwners();
		for (let n of this.options.requiredCapabilities ?? []) t.has(n) || e.push({
			kind: "missing-capability",
			message: `Required capability "${n}" is not provided by any registered plugin.`,
			pluginIds: [],
			capabilities: [n]
		});
		for (let n of this.options.exclusiveCapabilities ?? []) {
			let r = t.get(n) ?? [];
			r.length <= 1 || e.push({
				kind: "capability-conflict",
				message: `Exclusive capability "${n}" is provided by multiple plugins: ${r.join(", ")}.`,
				pluginIds: r,
				capabilities: [n]
			});
		}
		let n = new Set();
		for (let [r, i] of Object.entries(this.options.capabilityConflicts ?? {})) {
			let a = t.get(r) ?? [];
			if (a.length !== 0) for (let o of i) {
				let i = t.get(o) ?? [];
				if (i.length === 0) continue;
				let s = [r, o].sort().join("\0");
				n.has(s) || (n.add(s), e.push({
					kind: "capability-conflict",
					message: `Capabilities "${r}" and "${o}" are both provided.`,
					pluginIds: [...a, ...i],
					capabilities: [r, o]
				}));
			}
		}
		return e;
	}
	collectCapabilityOwners() {
		let e = new Map();
		for (let t of this.records.values()) for (let n of t.manifest.capabilities) {
			let r = e.get(n) ?? [];
			r.push(t.manifest.id), e.set(n, r);
		}
		return e;
	}
	removeFromSetupOrder(e) {
		let t = this.setupOrder.indexOf(e);
		t !== -1 && this.setupOrder.splice(t, 1);
	}
	notifyLifecycle(e, t) {
		for (let n of this.lifecycleListeners) n({
			type: e,
			pluginId: t
		});
	}
	removePluginExtensions(e) {
		this.context.grid.removeByPlugin(e), this.context.placement.removeByPlugin(e), this.context.assets.removeByPlugin(e), this.context.rendering.removeByPlugin(e), this.context.input.removeByPlugin(e), this.context.interactions.removeByPlugin(e), this.context.npc.removeByPlugin(e), this.context.blueprints.removeByPlugin(e), this.context.editor.removeByPlugin(e), this.context.save.removeByPlugin(e), this.context.services.removeByPlugin(e), this.context.systems.removeByPlugin(e), this.context.components.removeByPlugin(e);
	}
})();
function p$1(e = {}) {
	return new f$1(e);
}
function m(e) {
	return v(e) !== null;
}
function h$1(e) {
	return e === "*" || e.split(/\s+/).filter(Boolean).every((e) => {
		if (e.startsWith("^") || e.startsWith("~")) return v(e.slice(1)) !== null;
		let t = e.match(/^(>=|<=|>|<|=)(.+)$/);
		return t ? v(t[2]?.trim() ?? "") !== null : v(e) !== null;
	});
}
function g(e, t) {
	let n = v(e);
	return n ? t === "*" || t.split(/\s+/).filter(Boolean).every((e) => _(n, e)) : !1;
}
function _(e, t) {
	if (t.startsWith("^")) {
		let n = v(t.slice(1));
		return !n || y(e, n) < 0 ? !1 : y(e, n[0] > 0 ? [
			n[0] + 1,
			0,
			0
		] : n[1] > 0 ? [
			0,
			n[1] + 1,
			0
		] : [
			0,
			0,
			n[2] + 1
		]) < 0;
	}
	if (t.startsWith("~")) {
		let n = v(t.slice(1));
		return !n || y(e, n) < 0 ? !1 : y(e, [
			n[0],
			n[1] + 1,
			0
		]) < 0;
	}
	let n = t.match(/^(>=|<=|>|<|=)(.+)$/);
	if (n) {
		let t = n[1], r = v(n[2]?.trim() ?? "");
		if (!t || !r) return !1;
		let i = y(e, r);
		switch (t) {
			case ">": return i > 0;
			case ">=": return i >= 0;
			case "<": return i < 0;
			case "<=": return i <= 0;
			case "=": return i === 0;
			default: return !1;
		}
	}
	let r = v(t);
	return r ? y(e, r) === 0 : !1;
}
function v(e) {
	let t = e.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/);
	if (!t) return null;
	let n = Number(t[1]), r = Number(t[2]), i = Number(t[3]);
	return !Number.isSafeInteger(n) || !Number.isSafeInteger(r) || !Number.isSafeInteger(i) ? null : [
		n,
		r,
		i
	];
}
function y(e, t) {
	return e[0] === t[0] ? e[1] === t[1] ? e[2] === t[2] ? 0 : e[2] - t[2] : e[1] - t[1] : e[0] - t[0];
}
function b(e, t) {
	let n = e ?? "client";
	return n === "both" || n === t;
}
function x(e, t) {
	return e.filter((e) => b(e.runtime, t));
}
var O$2 = (() => new WeakSet())();
function k$1(e) {
	t$8() || e.hostCount() < 2 || O$2.has(e) || (O$2.add(e), i$9.warn("[FrameScheduler] More than one <FrameSchedulerHost /> is mounted for the same canvas. Only the first one ticks; remove the extra host."));
}
var A$1 = (() => 1)();
function j$1(e) {
	return e > 0 ? Math.min(e, A$1) : 0;
}
function M$3(e, t, r, i, a, o) {
	let s = j$1(a), c = t !== g$8 && g$8.isTickOwner(e), l = t.isTickOwner(e);
	for (let e = r; e < i; e++) c && g$8.tickPhase(e, s, o), l && t.tickPhase(e, s, o);
}
function N({ scheduler: a, metrics: s = !1 }) {
	let c = O(), u = a ?? c, [d$8] = useState(() => ({})), f = r();
	return useLayoutEffect(() => f?.stats.source("frames", () => u.getFrame()), [f, u]), useLayoutEffect(() => {
		let e = u.attachHost(d$8), t = u === g$8 ? void 0 : g$8.attachHost(d$8);
		return k$1(u), () => {
			t?.(), e();
		};
	}, [u, d$8]), useEffect(() => (u.setMetricsEnabled(s), () => u.setMetricsEnabled(!1)), [s, u]), useFrame((e, t) => {
		M$3(d$8, u, 0, m$9, t, y$8(e));
	}, b$7), useFrame((t, n) => {
		M$3(d$8, u, m$9, d.length, n, y$8(t));
	}, -1), null;
}
var M$2 = (() => (() => () => {}))();
var N$2 = (() => (() => 0))();
function P({ runtime: e, revision: t, children: n }) {
	let r = useContext(n$7), a = e === void 0 ? r.runtime : e, o = useSyncExternalStore(a?.subscribeLifecycle ?? M$2, a?.getLifecycleRevision ?? N$2, a?.getLifecycleRevision ?? N$2), c = t === void 0 ? e === void 0 ? r.revision : o : t + o, l = useMemo(() => ({
		runtime: a,
		revision: c
	}), [a, c]);
	return jsx(n$7.Provider, {
		value: l,
		children: jsx(Ie, {
			value: a?.store ?? null,
			children: jsx(T$4, {
				value: a?.timeStore ?? null,
				children: n
			})
		})
	});
}
var K$2 = (() => [
	"characterUrl",
	"vehicleUrl",
	"airplaneUrl",
	"ridingUrl"
])();
var q$2 = (() => ({
	characterUrl: "character",
	vehicleUrl: "vehicle",
	airplaneUrl: "airplane"
}))();
function Y(e) {
	return jsx(P, {
		runtime: e.runtime,
		revision: e.runtimeRevision,
		children: jsx(X$1, { ...e })
	});
}
function X$1(e) {
	let t = Re(), n = Le((e) => e.setMode), r = Le((e) => e.setUrls), i = Le((e) => e.replaceCameraOption), a = useMemo(() => {
		let t = e.urls;
		if (!t) return null;
		let n = {};
		for (let e of K$2) {
			let r = q$2[e], i = t[e] ?? (r ? t[r] : void 0);
			i !== void 0 && (n[e] = i);
		}
		return Object.keys(n).length > 0 ? n : null;
	}, [e.urls]);
	useEffect(() => {
		a && r(a);
	}, [a, r]);
	let s = useMemo(() => {
		let t = e.cameraOption;
		if (!t) return null;
		let n = t.distance ?? 15, r = t.type === "topDown", i = t.type === "firstPerson", a = {
			xDistance: t.xDistance ?? (r || i ? 0 : n),
			yDistance: t.yDistance ?? t.height ?? (r ? n : i ? f$8.FIRST_PERSON_EYE_HEIGHT : f$8.Y_DISTANCE),
			zDistance: t.zDistance ?? (r ? 0 : i ? f$8.FIRST_PERSON_FORWARD : n)
		};
		return t.fov !== void 0 && (a.fov = t.fov), a.zoom = t.zoom ?? f$8.ZOOM, a.focus = f$8.FOCUS, t.enableZoom !== void 0 && (a.enableZoom = t.enableZoom), t.minZoom !== void 0 && (a.minZoom = t.minZoom), t.maxZoom !== void 0 && (a.maxZoom = t.maxZoom), t.zoomSpeed !== void 0 && (a.zoomSpeed = t.zoomSpeed), t.enableCollision !== void 0 && (a.enableCollision = t.enableCollision), t.collisionMode !== void 0 && (a.collisionMode = t.collisionMode), t.collisionFadeOpacity !== void 0 && (a.collisionFadeOpacity = t.collisionFadeOpacity), t.dragOrbit !== void 0 && (a.dragOrbit = t.dragOrbit), t.smoothness !== void 0 && (a.smoothing = {
			position: t.smoothness,
			rotation: t.smoothness,
			fov: t.smoothness
		}), a;
	}, [e.cameraOption]);
	return useLayoutEffect(() => {
		if (e.mode && n(e.mode), e.cameraOption && n({ control: e.cameraOption.type }), s) {
			let e = {
				...t.getState().cameraOption,
				...s
			};
			delete e.offset, delete e.focusTarget, i(e);
		}
	}, [
		s,
		e.cameraOption,
		e.mode,
		e.runtimeRevision,
		i,
		n,
		t
	]), e.children;
}
function i(e) {
	return Number.isNaN(e.min.x) || Number.isNaN(e.min.y) || Number.isNaN(e.min.z) || Number.isNaN(e.max.x) || Number.isNaN(e.max.y) || Number.isNaN(e.max.z);
}
var a = (() => class {
	constructor(e = 10, t = 256) {
		if (this.cellSize = e, this.maxCells = t, this.entries = new Map(), this.columns = new Map(), this.overflow = new Set(), this.visited = new Set(), !Number.isFinite(e) || e <= 0 || !Number.isSafeInteger(t) || t < 1) throw RangeError("Bounds index requires a positive cell size and cell budget");
	}
	range(e) {
		let t = Math.floor(e.min.x / this.cellSize), n = Math.floor(e.max.x / this.cellSize), r = Math.floor(e.min.z / this.cellSize), i = Math.floor(e.max.z / this.cellSize);
		return !Number.isSafeInteger(t) || !Number.isSafeInteger(n) || !Number.isSafeInteger(r) || !Number.isSafeInteger(i) || (n - t + 1) * (i - r + 1) > this.maxCells ? null : {
			minX: t,
			maxX: n,
			minZ: r,
			maxZ: i
		};
	}
	update(e, t) {
		if (!t || t.isEmpty() || i(t)) {
			this.remove(e);
			return;
		}
		let n = this.entries.get(e);
		if (n?.bounds.equals(t)) return;
		let r = this.range(t), a = n?.range;
		if (n && (a === null && r === null || a && r && a.minX === r.minX && a.maxX === r.maxX && a.minZ === r.minZ && a.maxZ === r.maxZ)) {
			n.bounds.copy(t);
			return;
		}
		this.remove(e);
		let o = {
			id: e,
			bounds: t.clone(),
			range: r
		};
		if (this.entries.set(e, o), !r) {
			this.overflow.add(o);
			return;
		}
		for (let e = r.minX; e <= r.maxX; e++) {
			let t = this.columns.get(e);
			t || this.columns.set(e, t = new Map());
			for (let e = r.minZ; e <= r.maxZ; e++) {
				let n = t.get(e);
				n || t.set(e, n = new Set()), n.add(o);
			}
		}
	}
	remove(e) {
		let t = this.entries.get(e);
		if (!t) return;
		this.entries.delete(e), this.overflow.delete(t);
		let n = t.range;
		if (n) for (let e = n.minX; e <= n.maxX; e++) {
			let r = this.columns.get(e);
			if (r) {
				for (let e = n.minZ; e <= n.maxZ; e++) {
					let n = r.get(e);
					n?.delete(t), n?.size === 0 && r.delete(e);
				}
				r.size === 0 && this.columns.delete(e);
			}
		}
	}
	query(e, t = []) {
		if (t.length = 0, e.isEmpty() || i(e)) return t;
		let n = this.range(e);
		if (!n) {
			for (let n of this.entries.values()) e.intersectsBox(n.bounds) && t.push(n.id);
			return t;
		}
		this.visited.clear();
		for (let r = n.minX; r <= n.maxX; r++) {
			let i = this.columns.get(r);
			if (i) for (let r = n.minZ; r <= n.maxZ; r++) {
				let n = i.get(r);
				if (n) for (let r of n) this.visited.has(r) || (this.visited.add(r), e.intersectsBox(r.bounds) && t.push(r.id));
			}
		}
		for (let n of this.overflow) e.intersectsBox(n.bounds) && t.push(n.id);
		return this.visited.clear(), t;
	}
	clear() {
		this.entries.clear(), this.columns.clear(), this.overflow.clear(), this.visited.clear();
	}
})();
var o = (() => class {
	constructor() {
		this.revision = 0, this.objects = new Map(), this.interactionEvents = [], this.spatial = new e$5({ cellSize: 10 }), this.bounds = new a(), this.ray = new n$4.Ray(), this.rayBounds = new n$4.Box3(), this.rayEnd = new n$4.Vector3(), this.nearestPoint = new n$4.Vector3(), this.tempVector = new n$4.Vector3(), this.nearbyIds = [], this.nearbyIds2 = [];
	}
	getRevision() {
		return this.revision;
	}
	async init() {}
	update(e) {}
	dispose() {
		this.cleanup();
	}
	addObject(e) {
		this.objects.set(e.id, e), this.spatial.add(e.id, e.position), this.bounds.update(e.id, e.boundingBox), this.revision++;
	}
	removeObject(e) {
		this.objects.get(e) && (this.spatial.remove(e), this.bounds.remove(e));
		let t = this.objects.delete(e);
		return t && this.revision++, t;
	}
	getObject(e) {
		return this.objects.get(e);
	}
	getAllObjects() {
		return Array.from(this.objects.values());
	}
	getObjectsByType(e) {
		return this.getAllObjects().filter((t) => t.type === e);
	}
	updateObject(e, t) {
		let n = this.objects.get(e);
		if (!n) return !1;
		if (t.id !== void 0 && t.id !== e) throw TypeError("World object identity cannot change during update");
		let r = {
			...n,
			...t,
			id: e
		};
		return this.objects.set(e, r), this.bounds.update(e, r.boundingBox), t.position && this.spatial.update(e, t.position), this.revision++, !0;
	}
	getObjectsInRadius(e, t) {
		let n = this.spatial.getNearby(e, t, this.nearbyIds), r = [];
		for (let e of n) {
			let t = this.objects.get(e);
			t && r.push(t);
		}
		return r;
	}
	checkCollisions(e) {
		let t = this.objects.get(e);
		if (!t || !t.boundingBox) return [];
		let n = this.bounds.query(t.boundingBox, this.nearbyIds2), r = [];
		for (let i of n) {
			if (i === e) continue;
			let n = this.objects.get(i);
			n && n.boundingBox && t.boundingBox.intersectsBox(n.boundingBox) && r.push(n);
		}
		return r;
	}
	processInteraction(e) {
		this.interactionEvents.push(e), this.revision++, this.interactionEvents.length > 1e3 && (this.interactionEvents = this.interactionEvents.slice(-500));
	}
	getRecentEvents(e = 1e3) {
		let t = Date.now();
		return this.interactionEvents.filter((n) => t - n.timestamp <= e);
	}
	clearEvents() {
		this.interactionEvents.length = 0, this.revision++;
	}
	raycast(e, t, n = 100) {
		let r = Math.hypot(t.x, t.y, t.z);
		if (!Number.isFinite(r) || r === 0 || Number.isNaN(n) || n < 0 || !Number.isFinite(e.x) || !Number.isFinite(e.y) || !Number.isFinite(e.z)) return null;
		this.ray.origin.copy(e), this.ray.direction.copy(t).multiplyScalar(1 / r), n === Infinity ? (this.rayBounds.min.set(-Infinity, -Infinity, -Infinity), this.rayBounds.max.set(Infinity, Infinity, Infinity)) : (this.rayEnd.copy(e).addScaledVector(this.ray.direction, n), this.rayBounds.set(e, e).expandByPoint(this.rayEnd));
		let i = this.bounds.query(this.rayBounds, this.nearbyIds), a, o = n * n;
		for (let t of i) {
			let n = this.objects.get(t);
			if (n && n.boundingBox) {
				let t = this.ray.intersectBox(n.boundingBox, this.tempVector);
				if (t) {
					let r = e.distanceToSquared(t);
					if (r > o || a && r === o) continue;
					a = n, o = r, this.nearestPoint.copy(t);
				}
			}
		}
		return a ? {
			object: a,
			distance: Math.sqrt(o),
			point: this.nearestPoint.clone()
		} : null;
	}
	cleanup() {
		this.objects.clear(), this.interactionEvents.length = 0, this.spatial.clear(), this.bounds.clear(), this.revision++;
	}
})();
function s(e) {
	return {
		objectsInRadius: (t, n) => e.getObjectsInRadius(t, n),
		objectsByType: (t) => e.getObjectsByType(t),
		raycast: (t, n) => e.raycast(t, n)?.object ?? null
	};
}
var c = (() => class extends Ue$1 {
	constructor() {
		super({ eventLog: !0 }), this.enabled = !0, this.snapshotCache = new WeakMap();
	}
	suspend() {
		this.enabled = !1;
	}
	resume() {
		this.enabled = !0;
	}
	execute(e, t) {
		this.enabled && super.execute(e, t);
	}
	buildEngine(e, t) {
		if (!this.enabled) return null;
		let n = new o();
		return {
			system: n,
			state: {
				...t?.selectedObjectId === void 0 ? {} : { selectedObjectId: t.selectedObjectId },
				interactionMode: t?.interactionMode ?? "view",
				showDebugInfo: t?.showDebugInfo ?? !1
			},
			queries: s(n),
			revision: 0,
			dispose: () => n.dispose()
		};
	}
	executeCommand(e, n, r) {
		if (!this.enabled) return;
		e.revision++;
		let { system: i, state: a } = e;
		switch (n.type) {
			case "clearEvents":
				i.clearEvents();
				break;
			case "addObject":
				let { id: e, ...r } = n.data, o = typeof e == "string" && e.length > 0 ? e : n$3("world");
				i.addObject({
					...r,
					id: o
				});
				break;
			case "removeObject":
				i.removeObject(n.data.id), a.selectedObjectId === n.data.id && delete a.selectedObjectId;
				break;
			case "updateObject":
				i.updateObject(n.data.id, n.data.updates);
				break;
			case "selectObject":
				n.data.id === void 0 ? delete a.selectedObjectId : a.selectedObjectId = n.data.id;
				break;
			case "setInteractionMode":
				a.interactionMode = n.data.mode;
				break;
			case "toggleDebugInfo":
				a.showDebugInfo = !a.showDebugInfo;
				break;
			case "interact":
				let c = i.getObject(n.data.objectId);
				if (c && c.canInteract) i.processInteraction({
					type: "custom",
					object1Id: n.data.objectId,
					timestamp: Date.now(),
					data: { action: n.data.action }
				});
				break;
			case "cleanup": i.cleanup(), delete a.selectedObjectId, a.interactionMode = "view", a.showDebugInfo = !1;
		}
	}
	createSnapshot(e, t) {
		let { system: n, state: r, queries: i } = e, a = n.getRevision(), o = e.revision + a, s = this.snapshotCache.get(e), c = s && Date.now() < s.expires;
		if (s?.revision === o && c) return s.value;
		let l = s?.systemRevision === a, u = l && c ? s.value.events : n.getRecentEvents(), d = {
			objects: l ? s.value.objects : n.getAllObjects(),
			...r.selectedObjectId === void 0 ? {} : { selectedObjectId: r.selectedObjectId },
			interactionMode: r.interactionMode,
			showDebugInfo: r.showDebugInfo,
			events: u,
			objectsInRadius: i.objectsInRadius,
			objectsByType: i.objectsByType,
			raycast: i.raycast
		}, f = u.reduce((e, t) => Math.min(e, t.timestamp + 1001), Infinity);
		return this.snapshotCache.set(e, {
			revision: o,
			systemRevision: a,
			expires: f,
			value: d
		}), d;
	}
	addObject(e, n) {
		if (!this.enabled || !this.getEngine(e)) return "";
		let r = n.id, i = typeof r == "string" && r.length > 0 ? r : n$3("world");
		return this.execute(e, {
			type: "addObject",
			data: {
				...n,
				id: i
			}
		}), i;
	}
	removeObject(e, t) {
		this.execute(e, {
			type: "removeObject",
			data: { id: t }
		});
	}
	updateObject(e, t, n) {
		this.execute(e, {
			type: "updateObject",
			data: {
				id: t,
				updates: n
			}
		});
	}
	selectObject(e, t) {
		this.execute(e, {
			type: "selectObject",
			data: t === void 0 ? {} : { id: t }
		});
	}
	setInteractionMode(e, t) {
		this.execute(e, {
			type: "setInteractionMode",
			data: { mode: t }
		});
	}
	toggleDebugInfo(e) {
		this.execute(e, { type: "toggleDebugInfo" });
	}
	interact(e, t, n) {
		this.execute(e, {
			type: "interact",
			data: {
				objectId: t,
				action: n
			}
		});
	}
	cleanup(e) {
		this.execute(e, { type: "cleanup" });
	}
	clearEvents(e) {
		this.execute(e, { type: "clearEvents" });
	}
	getObjectsInRadius(e, t, n) {
		let r = this.getEngine(e);
		return r ? r.system.getObjectsInRadius(t, n) : [];
	}
	getObjectsByType(e, t) {
		let n = this.getEngine(e);
		return n ? n.system.getObjectsByType(t) : [];
	}
	raycast(e, t, n) {
		let r = this.getEngine(e);
		return r && r.system.raycast(t, n)?.object || null;
	}
})();
var rt = (() => "runtime.saveDiagnostics")();
var it = (() => "runtime:saveDiagnostic")();
var at = (() => "runtime:saveBindingRejected")();
function ot(e = {}) {
	let t = Math.max(1, e.maxEntries ?? 50), n = [], r = new Set(), i = 1;
	return {
		report(e) {
			let a = P$3(e.error), o = {
				...e,
				id: i,
				reportedAt: Date.now(),
				errorMessage: a,
				message: st(e, a)
			};
			i += 1, n.push(o), n.length > t && n.splice(0, n.length - t);
			for (let e of r) e(o);
			return o;
		},
		getDiagnostics() {
			return n.map((e) => ({ ...e }));
		},
		getLatest() {
			let e = n[n.length - 1];
			return e ? { ...e } : void 0;
		},
		clear() {
			n.length = 0;
		},
		subscribe(e) {
			return r.add(e), () => {
				r.delete(e);
			};
		}
	};
}
function st(e, t = P$3(e.error)) {
	return `Save domain "${e.key}" failed during ${e.phase} for slot "${e.slot}": ${t}`;
}
function P$3(e) {
	return e instanceof Error ? e.message : typeof e == "string" ? e : "Unknown save error";
}
var F = (() => [
	"pointerdown",
	"keydown",
	"touchstart"
])();
var I = (() => class {
	constructor(e = {}) {
		this.options = e, this.ctx = null, this.masterGain = null, this.bgmGain = null, this.sfxGain = null, this.bgmInterval = null, this.bgmStep = 0, this.currentBgm = null, this.bufferCache = new Map(), this.sources = new Map(), this.requests = new Map(), this.bgmGeneration = 0, this.bgmPlayback = new Map(), this.resumeAt = new Map(), this.playbackEnabled = !0, this.volumes = {
			master: 1,
			bgm: 1,
			sfx: 1
		};
	}
	ensure() {
		if (!this.canPlay()) return !1;
		if (this.ctx) return !0;
		if (typeof window > "u" || window.AudioContext === void 0) return !1;
		try {
			if (this.ctx = new window.AudioContext(), this.masterGain = this.ctx.createGain(), this.masterGain.connect(this.ctx.destination), this.bgmGain = this.ctx.createGain(), this.sfxGain = this.ctx.createGain(), this.bgmGain.connect(this.masterGain), this.sfxGain.connect(this.masterGain), this.masterGain.gain.value = this.volumes.master, this.bgmGain.gain.value = this.volumes.bgm, this.sfxGain.gain.value = this.volumes.sfx, this.ctx.state === "suspended") {
				let e = () => this.resume();
				for (let t of F) window.addEventListener(t, e, {
					once: !0,
					capture: !0,
					passive: !0
				});
			}
			return !0;
		} catch {
			return !1;
		}
	}
	resume() {
		this.ensure() && this.ctx?.state === "suspended" && this.ctx.resume().catch(() => void 0);
	}
	suspendPlayback() {
		this.playbackEnabled = !1, this.stopBgm();
		for (let e of this.requests.keys()) e.abort();
		for (let e of this.sources.keys()) this.stopSource(e);
	}
	resumePlayback() {
		this.playbackEnabled = !0;
	}
	canPlay() {
		return this.playbackEnabled && (this.options.canPlay?.() ?? !0);
	}
	getDiagnostics() {
		return {
			contextState: this.ctx?.state ?? "uninitialized",
			bgm: this.currentBgm?.id ?? null,
			activeSources: this.sources.size,
			pendingRequests: this.requests.size,
			decodedBuffers: this.bufferCache.size
		};
	}
	cancelSfx() {
		for (let [e, t] of this.requests) t || e.abort();
		for (let [e, t] of this.sources) t.bgm || this.stopSource(e);
	}
	setMasterVolume(e) {
		this.volumes.master = Math.max(0, Math.min(1, e)), this.masterGain && (this.masterGain.gain.value = this.volumes.master);
	}
	setBgmVolume(e) {
		this.volumes.bgm = Math.max(0, Math.min(1, e)), this.bgmGain && (this.bgmGain.gain.value = this.volumes.bgm);
	}
	setSfxVolume(e) {
		this.volumes.sfx = Math.max(0, Math.min(1, e)), this.sfxGain && (this.sfxGain.gain.value = this.volumes.sfx);
	}
	playSfx(e) {
		if (!this.ensure() || !this.ctx || !this.sfxGain) return;
		if (e.url) {
			this.playFromUrl(e.url, this.sfxGain, e.volume ?? 1);
			return;
		}
		let t = this.ctx.createOscillator(), n = this.ctx.createGain();
		t.type = e.type ?? "sine", t.frequency.value = e.freq ?? 440;
		let r = e.duration ?? .12, i = this.ctx.currentTime;
		n.gain.setValueAtTime(0, i), n.gain.linearRampToValueAtTime((e.volume ?? 1) * .3, i + .005), n.gain.exponentialRampToValueAtTime(1e-4, i + r), t.connect(n), n.connect(this.sfxGain), this.trackSource(t, n, !1), t.start(i), t.stop(i + r + .05);
	}
	playBgm(e) {
		if (!this.canPlay() || (this.stopBgm(1), !e) || !this.ensure() || !this.ctx || !this.bgmGain) return;
		if (this.currentBgm = e, e.url) {
			this.playFromUrl(e.url, this.bgmGain, e.volume ?? 1, !0);
			return;
		}
		let t = e.pattern ?? [
			0,
			4,
			7,
			4
		], n = e.intervalMs ?? 800, r = e.baseFreq ?? 220;
		this.bgmStep = 0;
		let i = () => {
			if (!this.ctx || !this.bgmGain) return;
			let i = t[this.bgmStep % t.length] ?? 0, a = r * 2 ** (i / 12), o = this.ctx.createOscillator(), s = this.ctx.createGain();
			o.type = "triangle", o.frequency.value = a;
			let c = this.ctx.currentTime;
			s.gain.setValueAtTime(0, c), s.gain.linearRampToValueAtTime((e.volume ?? 1) * .18, c + .04), s.gain.exponentialRampToValueAtTime(1e-4, c + n / 1e3 * .95), o.connect(s), s.connect(this.bgmGain), this.trackSource(o, s, !0), o.start(c), o.stop(c + n / 1e3 + .05), this.bgmStep += 1;
		};
		i(), this.bgmInterval = window.setInterval(i, n);
	}
	stopBgm(e = 0) {
		this.bgmGeneration++;
		for (let [e, t] of this.requests) t && e.abort();
		this.bgmInterval !== null && (window.clearInterval(this.bgmInterval), this.bgmInterval = null), this.currentBgm = null;
		for (let [t, n] of this.sources) n.bgm && (this.rememberPlayback(t), e > 0 && this.ctx ? this.fadeOut(t, n.gain, e) : this.stopSource(t));
	}
	async dispose() {
		this.stopBgm();
		for (let e of this.requests.keys()) e.abort();
		this.requests.clear();
		for (let e of this.sources.keys()) this.stopSource(e);
		this.bufferCache.clear(), this.bgmGain?.disconnect(), this.sfxGain?.disconnect(), this.masterGain?.disconnect();
		let e = this.ctx;
		this.ctx = null, this.bgmGain = this.sfxGain = this.masterGain = null, e && e.state !== "closed" && await e.close();
	}
	fadeOut(e, t, n) {
		try {
			let r = this.ctx.currentTime;
			t.gain.cancelScheduledValues(r), t.gain.setValueAtTime(t.gain.value, r), t.gain.linearRampToValueAtTime(0, r + n), e.stop(r + n);
		} catch {
			this.stopSource(e);
		}
	}
	rememberPlayback(e) {
		let t = this.bgmPlayback.get(e);
		if (!t || !this.ctx) return;
		this.bgmPlayback.delete(e);
		let n = t.offset + this.ctx.currentTime - t.startedAt;
		this.resumeAt.set(t.url, t.duration > 0 ? n % t.duration : 0);
	}
	trackSource(e, t, n) {
		this.sources.set(e, {
			gain: t,
			bgm: n
		}), e.onended = () => this.releaseSource(e);
	}
	releaseSource(e) {
		let t = this.sources.get(e);
		t && (this.sources.delete(e), this.bgmPlayback.delete(e), e.onended = null, e.disconnect(), t.gain.disconnect());
	}
	stopSource(e) {
		try {
			e.stop();
		} catch {}
		this.releaseSource(e);
	}
	getCurrentBgmId() {
		return this.currentBgm?.id ?? null;
	}
	async playFromUrl(e, t, n, r = !1) {
		let i = this.ctx;
		if (!i) return;
		let a = this.bgmGeneration, o = new AbortController();
		this.requests.set(o, r);
		let s = () => this.ctx === i && !o.signal.aborted && (!r || a === this.bgmGeneration);
		try {
			let a = this.bufferCache.get(e);
			if (!a) {
				let t = await fetch(e, { signal: o.signal });
				if (!t.ok || !s()) return;
				let n = await t.arrayBuffer();
				if (!s() || (a = await i.decodeAudioData(n), !s())) return;
				this.bufferCache.set(e, a);
			}
			if (!s()) return;
			let c = i.createBufferSource();
			c.buffer = a, c.loop = r;
			let l = i.createGain(), u = i.currentTime, d = r ? this.resumeAt.get(e) ?? 0 : 0;
			r ? (l.gain.setValueAtTime(0, u), l.gain.linearRampToValueAtTime(n, u + 1)) : l.gain.value = n, c.connect(l), l.connect(t), this.trackSource(c, l, r);
			try {
				r ? c.start(u, d) : c.start();
			} catch (e) {
				throw this.releaseSource(c), e;
			}
			r && this.bgmPlayback.set(c, {
				url: e,
				startedAt: u,
				offset: d,
				duration: a.duration ?? 0
			});
		} catch {} finally {
			this.requests.delete(o);
		}
	}
})();
var L = (() => null)();
function ct(e = {}) {
	return new I(e);
}
function lt() {
	return L ||= new I(), L;
}
function ut(e = ct()) {
	return create((t, n) => ({
		masterMuted: !1,
		bgmMuted: !1,
		sfxMuted: !1,
		masterVolume: .6,
		bgmVolume: .4,
		sfxVolume: .7,
		currentBgmId: null,
		bgmRevision: 0,
		setMaster: (e) => {
			t({ masterVolume: Math.max(0, Math.min(1, e)) }), n().apply();
		},
		setBgm: (e) => {
			t({ bgmVolume: Math.max(0, Math.min(1, e)) }), n().apply();
		},
		setSfx: (e) => {
			t({ sfxVolume: Math.max(0, Math.min(1, e)) }), n().apply();
		},
		toggleMaster: () => {
			t({ masterMuted: !n().masterMuted }), n().apply();
		},
		toggleBgm: () => {
			t({ bgmMuted: !n().bgmMuted }), n().apply();
		},
		toggleSfx: () => {
			t({ sfxMuted: !n().sfxMuted }), n().apply();
		},
		playSfx: (t) => {
			if (!e.canPlay()) return;
			let r = n();
			r.masterMuted || r.sfxMuted || (n().apply(), e.resume(), e.playSfx(t));
		},
		playBgm: (r) => {
			e.canPlay() && (n().apply(), r && e.resume(), e.playBgm(r), t((t) => ({
				currentBgmId: e.getCurrentBgmId(),
				bgmRevision: t.bgmRevision + 1
			})));
		},
		stopBgm: () => {
			e.stopBgm(1), t((e) => ({
				currentBgmId: null,
				bgmRevision: e.bgmRevision + 1
			}));
		},
		apply: () => {
			let t = n(), r = e;
			r.setMasterVolume(t.masterMuted ? 0 : t.masterVolume), r.setBgmVolume(t.bgmMuted ? 0 : t.bgmVolume), r.setSfxVolume(t.sfxMuted ? 0 : t.sfxVolume);
		},
		serialize: () => {
			let e = n();
			return {
				version: 1,
				masterMuted: e.masterMuted,
				bgmMuted: e.bgmMuted,
				sfxMuted: e.sfxMuted,
				masterVolume: e.masterVolume,
				bgmVolume: e.bgmVolume,
				sfxVolume: e.sfxVolume
			};
		},
		prepareHydrate: (e) => {
			if (e == null) return () => {};
			if (typeof e != "object" || e.version !== 1 || ![
				e.masterMuted,
				e.bgmMuted,
				e.sfxMuted
			].every((e) => typeof e == "boolean") || ![
				e.masterVolume,
				e.bgmVolume,
				e.sfxVolume
			].every((e) => typeof e == "number" && Number.isFinite(e) && e >= 0 && e <= 1)) throw TypeError("Invalid audio snapshot");
			let { masterMuted: r, bgmMuted: i, sfxMuted: a, masterVolume: o, bgmVolume: s, sfxVolume: c } = e;
			return () => {
				t({
					masterMuted: r,
					bgmMuted: i,
					sfxMuted: a,
					masterVolume: o,
					bgmVolume: s,
					sfxVolume: c
				}), n().apply();
			};
		},
		hydrate: (e) => n().prepareHydrate(e)()
	}));
}
var dt = (() => t$6("audio"))();
var { useStore: R, useStoreApi: z } = (() => a$5("useAudioStore", () => ut(lt()), () => r()?.audioStore))();
var B = (() => class {
	constructor(e) {
		this.target = e, this.listeners = new Set(), this.listenerSnapshot = [], this.snapshot = [], this.focused = !0, this.reads = 0, this.generation = 0, this.polling = !1, this.pollRequested = !1, this.status = "idle", this.focus = () => {
			this.focused = !0, this.wake();
		}, this.blur = () => {
			this.focused = !1, this.wake();
		}, this.wake = () => {
			this.cancelFrame(), this.poll();
		}, this.poll = () => {
			if (this.polling) {
				this.pollRequested = !0;
				return;
			}
			if (this.pollRequested = !1, this.frame = void 0, !this.listeners.size) return;
			this.polling = !0;
			let e = this.generation, t = [];
			if (!this.focused || this.target.document.hidden) this.status = "paused";
			else if (typeof this.target.navigator.getGamepads != "function") this.status = "unsupported";
			else try {
				this.reads++, t = this.target.navigator.getGamepads(), this.status = "ready";
			} catch {
				this.status = "blocked";
			}
			this.snapshot = t;
			for (let n of this.listenerSnapshot) {
				if (e !== this.generation) break;
				this.listeners.has(n) && this.notify(n.listener, t);
			}
			if (this.polling = !1, this.listeners.size && this.frame === void 0 && (this.pollRequested || e === this.generation && this.focused && !this.target.document.hidden && this.status === "ready" && t.some((e) => e?.connected))) {
				let e = this.generation, t = this.target.requestAnimationFrame(() => {
					this.frame === t && this.generation === e && this.poll();
				});
				this.frame = t;
			}
		};
	}
	subscribe(e) {
		let t = { listener: e }, n = this.listeners.size === 0;
		return this.listeners.add(t), this.listenerSnapshot = [...this.listeners], n ? (this.focused = this.target.document.hasFocus(), this.target.addEventListener("gamepadconnected", this.wake), this.target.addEventListener("gamepaddisconnected", this.wake), this.target.addEventListener("focus", this.focus), this.target.addEventListener("blur", this.blur), this.target.document.addEventListener("visibilitychange", this.wake), this.poll()) : this.notify(e, this.snapshot), () => {
			this.listeners.delete(t) && (this.listenerSnapshot = [...this.listeners], !this.listeners.size && (this.generation++, this.cancelFrame(), this.snapshot = [], this.status = "idle", this.target.removeEventListener("gamepadconnected", this.wake), this.target.removeEventListener("gamepaddisconnected", this.wake), this.target.removeEventListener("focus", this.focus), this.target.removeEventListener("blur", this.blur), this.target.document.removeEventListener("visibilitychange", this.wake)));
		};
	}
	getStats() {
		return {
			subscribers: this.listeners.size,
			pendingFrames: Number(this.frame !== void 0),
			reads: this.reads,
			status: this.status
		};
	}
	notify(e, t) {
		try {
			e(t);
		} catch (e) {
			i$9.error("Gamepad input consumer failed", e instanceof Error ? e : String(e));
		}
	}
	cancelFrame() {
		this.frame !== void 0 && this.target.cancelAnimationFrame(this.frame), this.frame = void 0;
	}
})();
var ft = (() => new WeakMap())();
function V(e = window) {
	let t = ft.get(e);
	return t || (t = new B(e), ft.set(e, t)), t;
}
var H$1 = (() => [
	"A",
	"B",
	"X",
	"Y",
	"LB",
	"RB",
	"LT",
	"RT",
	"Back",
	"Start",
	"LeftStick",
	"RightStick",
	"DPadUp",
	"DPadDown",
	"DPadLeft",
	"DPadRight",
	"Guide"
])();
var U$1 = (() => ({
	A: "space",
	B: "escape",
	X: "keyF",
	Y: "keyE",
	RB: "shift",
	Back: "escape",
	Start: "escape",
	DPadUp: "forward",
	DPadDown: "backward",
	DPadLeft: "leftward",
	DPadRight: "rightward"
}))();
var W$1 = (() => ((e, t, n) => Number.isFinite(e) ? Math.max(t, Math.min(n, e)) : 0))();
function G$1(e, t, n, r) {
	r.set(W$1(e, -1, 1), W$1(t, -1, 1));
	let i = r.length();
	return i <= n ? r.set(0, 0) : r.multiplyScalar((Math.min(1, i) - n) / ((1 - n) * i));
}
var pt = (() => class {
	constructor(e, t, r, i = {}, a, o) {
		this.backend = e, this.scope = t, this.eligible = r, this.source = a, this.onManualMovement = o, this.running = !1, this.blocked = new Uint8Array(17), this.blockedLeft = !1, this.blockedRight = !1, this.armed = !1, this.changes = 0, this.selectedIndex = null, this.mappingSupported = !0, this.state = {
			connected: !1,
			leftStick: new n$4.Vector2(),
			rightStick: new n$4.Vector2(),
			triggers: {
				left: 0,
				right: 0
			},
			buttons: Object.fromEntries(H$1.map((e) => [e, !1])),
			vibration: {
				weak: 0,
				strong: 0
			}
		}, this.scratchLeft = new n$4.Vector2(), this.scratchRight = new n$4.Vector2(), this.generation = 0, this.inputEpoch = 0, this.release = () => {
			this.inputEpoch++, this.armed = !1, this.deviceId = void 0, this.deviceMapping = void 0, this.selectedIndex = null;
			let e = this.state.connected, t = this.inputEpoch;
			this.state.connected = !1, this.state.leftStick.set(0, 0), this.state.rightStick.set(0, 0), this.state.triggers.left = 0, this.state.triggers.right = 0;
			for (let e of H$1) this.state.buttons[e] = !1;
			if (this.ownership.release(), e && t === this.inputEpoch) try {
				this.publish();
			} catch (e) {
				i$9.error("Gamepad state cleanup failed", e instanceof Error ? e : String(e));
			}
		}, this.options = this.copyOptions(i), this.ownership = re(e);
	}
	get lookSpeed() {
		return this.options.lookSpeed ?? 2.5;
	}
	configure(e) {
		let t = this.copyOptions({
			...this.options,
			...e
		});
		this.release(), this.options = t, this.refresh();
	}
	resume() {
		this.running = !0, this.refresh();
	}
	suspend() {
		this.running = !1, this.stop();
	}
	refresh() {
		if (!(this.running && this.options.enabled !== !1 && this.eligible())) {
			this.stop();
			return;
		}
		if (this.disconnect) return;
		let e = this.source ?? (typeof window > "u" ? void 0 : V());
		if (!e) return;
		let t = ++this.generation, n, r = this.scope.onBlur(this.release);
		this.disconnect = () => {
			r(), n?.();
		};
		try {
			let r = e.subscribe((e) => {
				this.running && this.generation === t && this.sample(e);
			});
			this.running && this.generation === t ? n = r : r();
		} catch (e) {
			throw this.stop(), e;
		}
	}
	getStats() {
		return {
			active: !!this.disconnect,
			connected: this.state.connected,
			selectedIndex: this.selectedIndex,
			mappingSupported: this.mappingSupported,
			changes: this.changes
		};
	}
	copyOptions(e) {
		if (e.index !== void 0 && (!Number.isInteger(e.index) || e.index < 0)) throw RangeError("Gamepad index must be a non-negative integer");
		let t = e.deadzone ?? .15, n = e.lookSpeed ?? 2.5;
		if (!Number.isFinite(t) || t < 0 || t >= 1) throw RangeError("Gamepad deadzone must be between 0 and 1");
		if (!Number.isFinite(n) || n < 0) throw RangeError("Gamepad look speed must be non-negative");
		for (let t of [...Object.values(e.mapping?.axes ?? {}), ...Object.values(e.mapping?.buttons ?? {})]) if (!Number.isInteger(t) || t < 0) throw RangeError("Gamepad mapping indices must be non-negative integers");
		return {
			...e,
			deadzone: t,
			lookSpeed: n,
			...e.bindings ? { bindings: { ...e.bindings } } : {},
			...e.mapping ? { mapping: {
				axes: { ...e.mapping.axes },
				buttons: { ...e.mapping.buttons }
			} } : {}
		};
	}
	stop() {
		let e = this.disconnect;
		this.disconnect = void 0;
		let t = ++this.generation;
		try {
			e?.();
		} catch (e) {
			i$9.error("Gamepad source cleanup failed", e instanceof Error ? e : String(e));
		}
		t === this.generation && this.release();
	}
	publish() {
		this.changes++, this.backend.updateGamepad?.(this.state);
	}
	sample(e) {
		if (!this.eligible() || !this.scope.isFocused()) {
			this.release();
			return;
		}
		let t = this.generation, n, r;
		for (let t of e) if (!(!t?.connected || this.options.index !== void 0 && t.index !== this.options.index)) {
			if (t.mapping === "standard" || this.options.mapping) {
				n = t;
				break;
			}
			r ??= t;
		}
		if (n ??= r, this.mappingSupported = !n || n.mapping === "standard" || !!this.options.mapping, !n || !this.mappingSupported) {
			this.release();
			return;
		}
		if (this.selectedIndex !== n.index || this.deviceId !== n.id || this.deviceMapping !== n.mapping) {
			let e = this.inputEpoch;
			if (this.release(), t !== this.generation || this.inputEpoch !== e + 1 || !this.running) return;
		}
		this.deviceId = n.id, this.deviceMapping = n.mapping, this.selectedIndex = n.index;
		let i = this.options.mapping?.axes, a = this.options.deadzone;
		G$1(n.axes[i?.leftX ?? 0] ?? 0, n.axes[i?.leftY ?? 1] ?? 0, a, this.scratchLeft), G$1(n.axes[i?.rightX ?? 2] ?? 0, n.axes[i?.rightY ?? 3] ?? 0, a, this.scratchRight), this.armed || (this.blockedLeft = this.scratchLeft.lengthSq() > 0, this.blockedRight = this.scratchRight.lengthSq() > 0), this.blockedLeft && (this.scratchLeft.lengthSq() ? this.scratchLeft.set(0, 0) : this.blockedLeft = !1), this.blockedRight && (this.scratchRight.lengthSq() ? this.scratchRight.set(0, 0) : this.blockedRight = !1);
		let o = !this.state.connected || !this.state.leftStick.equals(this.scratchLeft) || !this.state.rightStick.equals(this.scratchRight);
		this.state.connected = !0, this.state.leftStick.copy(this.scratchLeft), this.state.rightStick.copy(this.scratchRight);
		let s = this.inputEpoch;
		for (let e = 0; e < H$1.length; e++) {
			let t = H$1[e], r = n.buttons[this.options.mapping?.buttons?.[t] ?? e], i = W$1(r?.value, 0, 1), a = !!r?.pressed || i >= .5;
			this.armed || (this.blocked[e] = Number(a || i > .01)), !a && i <= .01 && (this.blocked[e] = 0);
			let s = !this.blocked[e] && a;
			if (this.state.buttons[t] !== s && (this.state.buttons[t] = s, o = !0), t === "LT" || t === "RT") {
				let n = t === "LT" ? "left" : "right", r = this.blocked[e] ? 0 : i;
				this.state.triggers[n] !== r && (this.state.triggers[n] = r, o = !0);
			}
		}
		if (this.armed = !0, !((this.state.leftStick.lengthSq() > 0 || this.state.buttons.DPadUp || this.state.buttons.DPadDown || this.state.buttons.DPadLeft || this.state.buttons.DPadRight) && (this.onManualMovement?.(), this.backend.getMouse().isActive && this.backend.updateMouse({
			isActive: !1,
			shouldRun: !1,
			hasArrived: !1
		}), t !== this.generation || s !== this.inputEpoch || !this.running)) && (o && this.publish(), this.scope.isFocused())) for (let e of H$1) {
			if (t !== this.generation || s !== this.inputEpoch || !this.running) return;
			let n = this.options.bindings?.[e] === void 0 ? U$1[e] : this.options.bindings[e];
			n && this.ownership.set(e, n, this.state.buttons[e]);
		}
	}
})();
var mt = (() => class {
	constructor() {
		this.counters = new Map(), this.sources = new Map();
	}
	counter(e) {
		if (this.sources.has(e)) throw Error(`Engine stat is already a source: ${e}`);
		let t = this.counters.get(e);
		return t || this.counters.set(e, t = { value: 0 }), t;
	}
	source(e, t, n = "cumulative") {
		if (this.counters.has(e)) throw Error(`Engine stat is already a counter: ${e}`);
		let r = {
			read: t,
			kind: n,
			base: n === "cumulative" ? t() : 0
		};
		return this.sources.set(e, r), () => {
			this.sources.get(e) === r && this.sources.delete(e);
		};
	}
	snapshot() {
		let e = {};
		for (let [t, n] of this.counters) e[t] = n.value;
		for (let [t, n] of this.sources) e[t] = n.kind === "cumulative" ? n.read() - n.base : n.read();
		return e;
	}
	reset() {
		for (let e of this.counters.values()) e.value = 0;
		for (let e of this.sources.values()) e.kind === "cumulative" && (e.base = e.read());
	}
})();
function ht(e, t, n) {
	return t === n ? !0 : t < n ? e >= t && e < n : e >= t || e < n;
}
function gt(e, t) {
	return e.weekdays && e.weekdays.length > 0 && !e.weekdays.includes(t.weekday) || e.seasons && e.seasons.length > 0 && !e.seasons.includes(t.season) ? !1 : ht(t.hour, e.startHour, e.endHour);
}
function K$1(e, t) {
	for (let n of e.entries) if (gt(n, t)) return {
		position: n.position,
		activity: n.activity ?? "idle",
		...n.rotationY === void 0 ? {} : { rotationY: n.rotationY },
		...n.dialogTreeId ? { dialogTreeId: n.dialogTreeId } : {},
		source: n
	};
	let n = e.defaultEntry;
	return {
		position: n?.position ?? [
			0,
			0,
			0
		],
		activity: n?.activity ?? "idle",
		...n?.rotationY === void 0 ? {} : { rotationY: n.rotationY },
		...n?.dialogTreeId ? { dialogTreeId: n.dialogTreeId } : {},
		source: null
	};
}
var q$1 = (() => class {
	constructor() {
		this.map = new Map(), this.listeners = new Set(), this.subscribe = (e) => (this.listeners.add(e), () => {
			this.listeners.delete(e);
		});
	}
	publish() {
		for (let e of this.listeners) e();
	}
	register(e) {
		this.map.set(e.npcId, e), this.publish();
	}
	unregister(e) {
		this.map.delete(e) && this.publish();
	}
	get(e) {
		return this.map.get(e);
	}
	resolve(e, t) {
		let n = this.map.get(e);
		return n ? K$1(n, t) : null;
	}
	all() {
		return Array.from(this.map.values());
	}
	clear() {
		this.map.size && (this.map.clear(), this.publish());
	}
})();
function _t() {
	return new q$1();
}
function Dt(e, t) {
	if (e === t) return !0;
	if (e.size !== t.size) return !1;
	for (let n of e) if (!t.has(n)) return !1;
	return !0;
}
function Ot() {
	return create((e) => ({
		rooms: new Map(),
		portals: new Map(),
		currentRoomId: null,
		visibleRoomIds: new Set(),
		initializedSceneId: null,
		registerRoom: (t) => e((e) => {
			let n = new Map(e.rooms);
			return n.set(t.id, t), { rooms: n };
		}),
		unregisterRoom: (t) => e((e) => {
			if (!e.rooms.has(t)) return e;
			let n = new Map(e.rooms);
			return n.delete(t), {
				rooms: n,
				currentRoomId: e.currentRoomId === t ? null : e.currentRoomId
			};
		}),
		registerPortal: (t) => e((e) => {
			let n = new Map(e.portals);
			return n.set(t.id, t), { portals: n };
		}),
		unregisterPortal: (t) => e((e) => {
			if (!e.portals.has(t)) return e;
			let n = new Map(e.portals);
			return n.delete(t), { portals: n };
		}),
		setVisibleRooms: (t, n, r) => e((e) => e.initializedSceneId === t && e.currentRoomId === n && Dt(e.visibleRoomIds, r) ? e : {
			initializedSceneId: t,
			currentRoomId: n,
			visibleRoomIds: r
		}),
		reset: () => e({
			currentRoomId: null,
			visibleRoomIds: new Set(),
			initializedSceneId: null
		})
	}));
}
var jt = (() => class {
	constructor() {
		this.entries = new Set(), this.enabled = !0;
	}
	register(e) {
		let t = { view: e };
		return this.entries.add(t), this.selected = t, this.enabled && this.attach(t), () => {
			this.entries.delete(t) && (t.detach?.(), this.selected === t && (this.selected = [...this.entries].at(-1)));
		};
	}
	attach(e) {
		let t = e.view.surface;
		if (!t) return;
		let n = () => {
			this.enabled && (this.selected = e);
		};
		t.addEventListener("pointerdown", n), t.addEventListener("focusin", n), e.detach = () => {
			t.removeEventListener("pointerdown", n), t.removeEventListener("focusin", n);
		};
	}
	current() {
		return this.enabled ? this.selected?.view ?? null : null;
	}
	suspend() {
		this.enabled = !1;
		for (let e of this.entries) e.detach?.(), delete e.detach;
	}
	resume() {
		if (!this.enabled) {
			this.enabled = !0;
			for (let e of this.entries) this.attach(e);
		}
	}
	dispose() {
		this.suspend(), this.entries.clear(), this.selected = void 0;
	}
})();
var Mt = (() => (() => ({
	objects: [],
	selectedObjectId: void 0,
	interactionMode: "view",
	showDebugInfo: !1,
	events: [],
	loading: !1,
	error: void 0
})))();
var Y$1 = (() => ((e) => ({
	objects: e.objects,
	selectedObjectId: e.selectedObjectId,
	interactionMode: e.interactionMode,
	showDebugInfo: e.showDebugInfo,
	events: e.events,
	loading: !1,
	error: void 0
})))();
function X({ bridge: e, worldId: t, owned: n = !1, active: r = !0 }) {
	return (i, a) => {
		let o, s = !1, c = (e, n) => {
			s && n === t && i(Y$1(e));
		}, l = () => {
			if (s) return;
			n && e.resume();
			let r = a();
			if (!e.getEngine(t)) {
				e.register(t, r ? {
					selectedObjectId: r.selectedObjectId,
					interactionMode: r.interactionMode,
					showDebugInfo: r.showDebugInfo
				} : {});
				let n = e.getEngine(t)?.system;
				if (r) {
					for (let e of r.objects) n?.addObject(e);
					for (let e of r.events) n?.processInteraction(e);
				}
			}
			s = !0, o = e.subscribe(c);
			let i = e.snapshot(t);
			r && i && c(i, t);
		}, u = () => {
			if (s) try {
				let n = e.snapshot(t);
				n && c(n, t);
			} finally {
				s = !1, o?.(), o = void 0, n && (e.suspend(), e.dispose());
			}
		};
		r ? l() : n && e.suspend();
		let d = s ? e.snapshot(t) : null, f = (e, t) => {
			if (!s) return e;
			try {
				let e = t();
				return (a().loading || a().error !== void 0) && i({
					loading: !1,
					error: void 0
				}), e;
			} catch (t) {
				return i({
					loading: !1,
					error: t instanceof Error ? t.message : String(t)
				}), e;
			}
		};
		return {
			...d ? Y$1(d) : Mt(),
			activateWorldBridge: l,
			deactivateWorldBridge: u,
			addObject: (n) => f("", () => e.addObject(t, n)),
			removeObject: (n) => f(!1, () => e.getEngine(t)?.system.getObject(n) ? (e.removeObject(t, n), !0) : !1),
			updateObject: (n, r) => f(!1, () => e.getEngine(t)?.system.getObject(n) ? (e.updateObject(t, n, r), !0) : !1),
			selectObject: (n) => f(void 0, () => e.selectObject(t, n)),
			setInteractionMode: (n) => f(void 0, () => e.setInteractionMode(t, n)),
			toggleDebugInfo: () => f(void 0, () => e.toggleDebugInfo(t)),
			setLoading: (e) => i({ loading: e }),
			setError: (e) => i({ error: e }),
			clearEvents: () => f(void 0, () => e.clearEvents(t)),
			getBridge: () => e,
			getObjectsInRadius: (n, r) => s ? e.getObjectsInRadius(t, n, r) : [],
			getObjectsByType: (n) => s ? e.getObjectsByType(t, n) : [],
			raycast: (n, r) => s ? e.raycast(t, n, r) : null,
			interact: (n, r) => f(void 0, () => e.interact(t, n, r)),
			cleanup: () => {
				s ? f(void 0, () => e.cleanup(t)) : i(Mt());
			}
		};
	};
}
function Nt(e = "default", t = !0) {
	let n = new c();
	return create()(X({
		bridge: n,
		worldId: e,
		owned: !0,
		active: t
	}));
}
function Lt(e) {
	if (!e || typeof e != "object") return !1;
	let t = e;
	return typeof t.key == "string" && typeof t.serialize == "function" && typeof t.hydrate == "function";
}
function Rt(e = {}) {
	let t = e.worldId ?? n$3();
	if (!t.trim()) throw TypeError("Runtime worldId must not be empty");
	let n = "inactive", r = (t, r) => {
		e.onError && n !== "inactive" ? i$8(e.onError, t, r) : a$7(t, r);
	}, i = l$2(), l = C$1(), h = d$4(), g = g$2(), _ = y$2(g), v = ct({ canPlay: () => !G.isRestoring() }), y = ut(v);
	v.suspendPlayback();
	let ce = E$1(), b = R$1(), x$8 = Ot();
	b.getState().suspendTransitions();
	let S = h$3(O$5({
		dialogStore: _,
		emit: (e, t) => U.context.events.emit(e, t)
	})), C = new y$3({ registry: S });
	C.suspend();
	let He = (e) => {
		C.dispatch(e).catch((t) => r(t, {
			source: "gameplay:trigger",
			label: e.type
		}));
	}, Ke$2 = t$1((e) => He({
		type: "enterArea",
		areaId: e
	})), qe, w = Ke();
	w.suspend();
	let T = new Wr(), E = new D(T, w, !1), D$8 = Ut(!1, (e) => He({
		type: "interaction",
		targetId: e.id,
		action: "interact"
	})), Je = e.inputExtensionId ?? "interaction.input", O = Pe(T, r), k = W$2({
		store: O,
		characterStore: ce,
		sceneStore: b,
		dialogStore: _
	}, !1), A = Rr(), j = new pt(T, w, () => O.getState().mode?.controller === "gamepad" && O.getState().interaction?.isActive !== !1 && !A.getState().isInEditMode(), e.gamepad === !1 ? { enabled: !1 } : e.gamepad, void 0, () => {
		O.getState().automation?.queue.isRunning && O.getState().stopAutomation(), F.getClickNavigationRoute().length && F.clearClickNavigationRoute();
	}), Ye, Xe, Ze$1 = () => {
		Ye?.(), Ye = void 0, Xe?.(), Xe = void 0, j.suspend();
	}, M = Tn();
	M.suspend();
	let N = vn({
		active: !1,
		isCurrent: ({ instance: e }) => {
			let t = Qe.getState().instances.get(e.id);
			return !!(t && t.brain === e.brain && t.templateId === e.templateId);
		}
	}), Qe = lr$1({ onInvalidateBrain: N.release });
	yn(M, N);
	let $e = _t(), et = Lt$1(), tt = De$1(), nt = Bt(), st = O$8(), P = new D$5(e.navigation), F = n$2(), I = new Fi$1(), L = Nt(t, !1), lt = L.getState().getBridge(), R = new jt();
	R.suspend();
	let z = we$1({ trample: () => ({
		position: I.getActiveState().position,
		isMoving: I.getGameStates().isMoving,
		isGrounded: I.getActiveState().isGround
	}) });
	z.suspend();
	let B = oa(l, r);
	B.suspend();
	let ft = new mt();
	ft.source("fixedTicks", () => B.clock.tick), ft.source("clockSystems", () => B.clock.systemCount, "gauge");
	let V = new Jn(Qe, B, {
		adapters: M,
		scoped: !0,
		navigation: P
	}), H = a$1(e.logger), U = p$1({
		...e.logger ? { logger: e.logger } : {},
		report: r
	}), W = e.pluginRuntime ?? "client", G = e.saveSystem ?? (e.saveOptions ? new re$1({
		report: r,
		...e.saveOptions
	}) : se({
		namespace: t,
		report: r
	})), ht = ot(e.saveDiagnostics), gt = [...e.saveBindings ?? []], K = new Map(), q = new Set(), vt = new WeakSet(), yt, bt, xt, St = !1, Ct = !1, wt = !1, Tt = !1, J = new Set(), Et = Promise.resolve(), Dt = 0, kt = new Set(), At, Mt, Y, X, Z, Pt = () => {
		let e = U.context.input.get(Je);
		if (!(T.getStats().active && e === X)) try {
			let t = e?.createAdapter();
			w.releaseFocus(), T.activate(t), X = e;
		} catch (e) {
			throw T.suspend(), X = void 0, e;
		}
	}, Ft = () => At ??= {
		physicsBridge: new Ui(),
		inputAdapter: T,
		events: U.context.events,
		extensionIds: {
			physics: "gaesup.runtime.physics",
			input: Je
		}
	}, It = () => {
		Dt++;
		for (let e of kt) try {
			e();
		} catch (e) {
			H.warn("Runtime lifecycle subscriber failed", { error: e });
		}
	};
	for (let t of x(e.plugins ?? [], W)) U.register(t);
	let Rt = (e) => {
		if (K.has(e.key)) return;
		let t = G.register({
			key: e.key,
			serialize: () => e.serialize() ?? null,
			hydrate: e.hydrate,
			...e.prepareHydrate ? { prepareHydrate: (t) => e.prepareHydrate(t) } : {},
			...e.owned ? { owned: !0 } : {},
			...e.revision ? { revision: () => e.revision() } : {},
			...e.reset ? { reset: () => e.reset() } : {}
		});
		K.set(e.key, t);
	}, zt = () => {
		for (let e of U.context.save.list()) Lt(e.value) && (Rt(e.value), q.add(e.value.key));
	}, Bt$2 = () => {
		let e = new Set();
		for (let t of U.context.save.list()) if (Lt(t.value) && (e.add(t.value.key), !(q.has(t.value.key) || vt.has(t.value)))) try {
			if (K.has(t.value.key)) throw new ae$1(t.value.key);
			Rt(t.value), q.add(t.value.key);
		} catch (e) {
			vt.add(t.value);
			let n = {
				key: t.value.key,
				pluginId: t.pluginId,
				error: e
			};
			H.warn(`Save binding "${t.value.key}" was rejected after runtime setup.`, n), U.context.events.emit(at, n);
		}
		for (let t of q) e.has(t) || (q.delete(t), K.get(t)?.(), K.delete(t));
	}, Vt = async () => {
		let t = e.assets?.source;
		t && await i.getState().loadAssets(t);
	}, Ht = () => {
		U.context.services.register(rt, ht, "gaesup.runtime"), St = !0, bt = G.subscribeDiagnostics((e) => {
			let t = ht.report(e);
			H.warn(t.message, t), U.context.events.emit(it, t);
		});
	}, Ut$3 = async (e) => {
		G.cancelPendingLoads();
		let t = xt;
		xt = void 0, Ze$1(), k.suspend(), E.suspend(), D$8.getState().suspend(), Z?.(), Z = void 0, T.suspend(), X = void 0, V.suspend(), M.suspend(), N.suspend(), R.suspend(), z.suspend(), B.suspend(), C.suspend(), w.suspend(), qe?.(), qe = void 0, Ke$2.reset(), b.getState().suspendTransitions(), x$8.getState().reset(), v.suspendPlayback(), y.getState().stopBgm();
		let n, r = !1, i = (e) => {
			r || (r = !0, n = e);
		}, a = async (e) => {
			try {
				await e();
			} catch (e) {
				i(e);
			}
		};
		t && await a(t), await a(() => v.dispose()), await a(() => L.getState().deactivateWorldBridge()), F.nextClickNavigationRequest(), await a(() => F.clearClickNavigationRoute());
		let o = e ? new Set(U.list().filter((e) => e.status === "failed").map((e) => e.manifest.id)) : new Set();
		await a(() => U.disposeAll());
		for (let e of [...U.list()].reverse()) (e.status === "ready" || o.has(e.manifest.id)) && await a(() => U.dispose(e.manifest.id));
		yt?.(), yt = void 0, q.clear(), await a(() => P.dispose()), await a(() => _.getState().close()), await a(() => et.getState().reset()), await a(() => tt.getState().reset()), await a(() => nt.getState().reset()), await a(() => O.disposeInteractions());
		let s = At, c = Mt;
		At = void 0, Mt = void 0, s && await a(() => s.physicsBridge.dispose()), c && await a(() => c.dispose());
		let l = Y;
		Y = void 0, l && await a(() => l.dispose());
		let u = bt;
		bt = void 0, u && await a(u);
		let d = [...K.values()];
		K.clear();
		for (let e of d) await a(e);
		St && (St = !1, await a(() => {
			U.context.services.remove(rt);
		})), Ct && (Ct = !1, await a(() => {
			U.context.services.remove(aa);
		})), wt && (wt = !1, await a(() => {
			U.context.services.remove(Fe$1);
		})), Tt && (Tt = !1, await a(() => {
			U.context.services.remove(Wi);
		}));
		for (let e of J) await a(() => {
			U.context.services.remove(e);
		});
		return J.clear(), r ? {
			failed: !0,
			error: n
		} : { failed: !1 };
	}, Q = (e, t) => {
		U.context.services.register(e, t, "gaesup.runtime"), J.add(e);
	}, Wt = async () => {
		if (n !== "active") {
			n = "setting-up";
			try {
				O.activateInteractions(), L.getState().activateWorldBridge(), U.context.services.register(aa, l, "gaesup.runtime"), Ct = !0, U.context.services.register(Fe$1, O, "gaesup.runtime"), wt = !0, U.context.services.register(Wi, {
					create: Ft,
					inputExtensionId: Je
				}, "gaesup.runtime"), Tt = !0, Q(zr, A), Q(ur, Qe);
				for (let [e, t] of Object.entries({
					"gaesup.runtime.npc-brain-adapters": M,
					"gaesup.runtime.npc-reinforcement": N,
					"gaesup.runtime.interactables-store": D$8,
					"gaesup.runtime.input-actions": E,
					"gaesup.runtime.gamepad": j,
					"gaesup.runtime.cinematics": k
				})) U.context.services.register(e, t, "gaesup.runtime"), J.add(e);
				Q(dt, y), Q(D$1, ce), Q(z$1, b), Q(f$5, h), Q(b$2, _);
				for (let [e, t] of Object.entries({
					"gaesup.runtime.world-object-store": L,
					"gaesup.runtime.world-bridge": lt,
					"gaesup.runtime.world-views": R,
					"gaesup.runtime.input-scope": w,
					"gaesup.runtime.gameplay-event-registry": S,
					"gaesup.runtime.gameplay-events": C
				})) U.context.services.register(e, t, "gaesup.runtime"), J.add(e);
				Ht(), U.context.services.register("gaesup.runtime.save-system", G, "gaesup.runtime"), J.add("gaesup.runtime.save-system");
				for (let e of gt) Rt(e);
				e.assets?.loadOnCreate && await Vt(), await U.setupAll(), zt(), yt = U.onLifecycle(Bt$2);
				let t = "gameplay-events";
				K.set(t, G.register({
					key: t,
					serialize: () => C.serialize(),
					revision: () => C.revision(),
					hydrate: (e) => C.hydrate(e),
					prepareHydrate: (e) => C.prepareHydrate(e)
				})), xt = G.registerRestoreGuard(() => {
					let e = Dt, t = n === "active", r = () => {
						t && n === "active" && Dt === e && (k.resume(), b.getState().resumeTransitions(), C.resume(), V.resume());
					};
					try {
						V.suspend(), k.suspend(), b.getState().suspendTransitions(), v.cancelSfx(), C.suspend();
					} catch (e) {
						throw r(), e;
					}
					return r;
				}), Pt(), Z = U.context.input.subscribe?.((e) => {
					(e === null || e === Je) && Pt();
				}), n = "active", C.resume(), b.getState().resumeTransitions(), v.resumePlayback(), w.resume(), z.resume(), R.resume(), M.resume(), N.resume(), V.resume(), D$8.getState().resume(), E.resume(), k.resume(), Ye = O.subscribe(() => j.refresh()), Xe = A.subscribe(() => j.refresh()), j.resume();
				let r = B.clock.addSystem({
					id: "gameplay-areas",
					phase: "postSimulation",
					update: () => Ke$2.update(I.getActiveState().position)
				}), i = l.getState().addListener((e) => {
					e.kind === "newHour" && He({
						type: "timeChanged",
						hour: e.time.hour
					});
				});
				qe = () => {
					r(), i();
				}, B.resume(), It();
			} catch (e) {
				throw await Ut$3(!0), n = "inactive", e;
			}
		}
	}, Gt = async () => {
		if (Ze$1(), k.suspend(), E.suspend(), D$8.getState().suspend(), Z?.(), Z = void 0, T.suspend(), V.suspend(), M.suspend(), N.suspend(), R.suspend(), lt.suspend(), z.suspend(), B.suspend(), C.suspend(), w.suspend(), b.getState().suspendTransitions(), x$8.getState().reset(), v.suspendPlayback(), y.getState().stopBgm(), n === "inactive") {
			let e = await Ut$3(!1);
			if (e.failed) throw e.error;
			return;
		}
		n = "disposing", It();
		let e = await Ut$3(!1);
		if (n = "inactive", e.failed) throw e.error;
	}, Kt = (e) => {
		let t = Et.then(e);
		return Et = t.catch(() => void 0), t;
	};
	return {
		worldId: t,
		reportError: r,
		assetStore: i,
		dialogRegistry: g,
		store: O,
		timeStore: l,
		clockLoop: B,
		stats: ft,
		inputScope: w,
		inputActions: E,
		gamepad: j,
		interactablesStore: D$8,
		cinematics: k,
		navigation: P,
		clickNavigation: F,
		stateManager: I,
		inputAdapter: T,
		grassManager: z,
		worldBridge: lt,
		worldObjectStore: L,
		worldViews: R,
		weatherStore: h,
		dialogStore: _,
		audioEngine: v,
		audioStore: y,
		characterStore: ce,
		sceneStore: b,
		roomVisibilityStore: x$8,
		gameplayEventRegistry: S,
		gameplayEvents: C,
		gameplayAreas: Ke$2,
		buildingStore: A,
		npcStore: Qe,
		npcScheduler: $e,
		npcSimulation: V,
		npcBrainAdapters: M,
		npcReinforcement: N,
		buildingRenderStore: et,
		buildingCullingStore: tt,
		buildingVisibilityStore: nt,
		navigationObstacles: st,
		get motions() {
			return Ft();
		},
		get motionBridge() {
			return Mt ??= new _t$1();
		},
		get animationBridge() {
			return Y ??= new Ze();
		},
		isActive: () => n === "active",
		getLifecycleRevision: () => Dt,
		subscribeLifecycle: (e) => (kt.add(e), () => {
			kt.delete(e);
		}),
		pluginRuntime: W,
		plugins: U,
		save: G,
		saveDiagnostics: ht,
		loadAssets: Vt,
		getService: (e) => U.context.services.get(e),
		requireService: (e) => U.context.services.require(e),
		setup: () => Kt(Wt),
		dispose: () => (G.cancelPendingLoads(), Kt(Gt))
	};
}
var u = (() => ({
	thirdPerson: {
		xDistance: 15,
		yDistance: 8,
		zDistance: 15,
		fov: 75,
		enableCollision: !0,
		enableZoom: !0,
		zoom: 1,
		smoothing: {
			position: .1,
			rotation: .1,
			fov: .1
		}
	},
	firstPerson: {
		xDistance: 0,
		yDistance: 2,
		zDistance: .45,
		fov: 75,
		enableCollision: !1,
		enableZoom: !1,
		zoom: 1,
		smoothing: {
			position: .2,
			rotation: .15,
			fov: .1
		}
	},
	chase: {
		xDistance: 10,
		yDistance: 5,
		zDistance: 10,
		fov: 70,
		enableCollision: !0,
		enableZoom: !0,
		zoom: 1,
		smoothing: {
			position: .15,
			rotation: .1,
			fov: .1
		}
	},
	topDown: {
		xDistance: 0,
		yDistance: 52,
		zDistance: 0,
		fov: 52,
		enableCollision: !1,
		enableZoom: !0,
		zoom: 1,
		minZoom: .3,
		maxZoom: 2.8,
		zoomSpeed: .001,
		smoothing: {
			position: .14,
			rotation: .14,
			fov: .14
		}
	},
	isometric: {
		xDistance: 15,
		yDistance: 15,
		zDistance: 15,
		fov: 60,
		enableCollision: !1,
		enableZoom: !0,
		zoom: 1,
		smoothing: {
			position: .1,
			rotation: .1,
			fov: .1
		}
	},
	sideScroll: {
		xDistance: 0,
		yDistance: 5,
		zDistance: 18,
		fov: 75,
		enableCollision: !1,
		enableZoom: !0,
		zoom: 1,
		smoothing: {
			position: .08,
			rotation: .1,
			fov: .1
		}
	},
	fixed: {
		xDistance: 0,
		yDistance: 0,
		zDistance: 0,
		fov: 75,
		enableCollision: !1,
		enableZoom: !1,
		zoom: 1,
		smoothing: {
			position: 0,
			rotation: 0,
			fov: 0
		}
	}
}))();
var O$1 = (() => 1e-6)();
var k = (() => 1e-4)();
var A = (() => new WeakMap())();
function j(e, t, n) {
	let r = n.getFrame(), i = A.get(e);
	if (i && i.scheduler === n && i.frame === r && i.entityId === t) return i.snapshot;
	let a = e.snapshot(t);
	return i ? (i.scheduler = n, i.frame = r, i.entityId = t, i.snapshot = a, a) : (A.set(e, {
		scheduler: n,
		frame: r,
		entityId: t,
		snapshot: a
	}), a);
}
var ee = (() => (() => ({
	x: 0,
	y: 0,
	z: 0,
	rx: 0,
	ry: 0,
	rz: 0,
	moving: !1,
	grounded: !1
})))();
function M$1(e, t) {
	let { position: n, rotation: r } = t, i = n.x - e.x, a = n.y - e.y, o = n.z - e.z;
	return i * i + a * a + o * o <= O$1 && Math.abs(r.x - e.rx) <= k && Math.abs(r.y - e.ry) <= k && Math.abs(r.z - e.rz) <= k && t.isMoving === e.moving && t.isGrounded === e.grounded ? !1 : (e.x = n.x, e.y = n.y, e.z = n.z, e.rx = r.x, e.ry = r.y, e.rz = r.z, e.moving = t.isMoving, e.grounded = t.isGrounded, !0);
}
var N$1 = (() => (() => ({
	position: new n$4.Vector3(0, 0, 0),
	velocity: new n$4.Vector3(0, 0, 0),
	rotation: new n$4.Euler(0, 0, 0),
	isMoving: !1,
	isGrounded: !1,
	speed: 0,
	height: 2
})))();
function P$2(n = {}) {
	let { updateInterval: r = 0, entityId: a, reactive: s = !0 } = n, c = ka(), l = useRef(null);
	l.current ||= N$1();
	let [, u] = useState(0), d = useRef(0), f = useRef(0), p = useRef(ee()), m = useRef(null), h = O(), { activeState: g, gameStates: _ } = fa(), v = (e) => a || (e.getPlayerEntityId() ?? void 0), b = (e, t, n) => {
		let r = t === e.getPlayerEntityId() ? g?.euler : void 0;
		l.current.rotation.copy(r ?? n);
	};
	return useEffect(() => {
		m.current = c;
		let e = m.current;
		if (!e) return;
		let t = e.subscribe((t, n) => {
			let i = v(e);
			if (!i || n !== i) return;
			let a = performance.now();
			if (f.current = a, r > 0 && a - d.current < r) return;
			d.current = a;
			let o = l.current;
			o.position.copy(t.position), o.velocity.copy(t.velocity), b(e, i, t.rotation), o.isMoving = t.isMoving, o.isGrounded = t.isGrounded, o.speed = t.speed, o.height = 2, s && M$1(p.current, o) && u((e) => e + 1);
		});
		return () => {
			t();
		};
	}, [
		a,
		r,
		s,
		c
	]), M("postPhysics", () => {
		let e = performance.now();
		if (r > 0 && e - d.current < r) return;
		let t = l.current, n = m.current;
		if (n) {
			let r = v(n);
			if (!(e - f.current < 16) && r) {
				let i = j(n, r, h);
				if (i) {
					t.position.copy(i.position), t.velocity.copy(i.velocity), b(n, r, i.rotation), t.isMoving = i.isMoving, t.isGrounded = i.isGrounded, t.speed = i.speed, t.height = 2, d.current = e, s && M$1(p.current, t) && u((e) => e + 1);
					return;
				}
			}
		}
		g?.position && (t.position.copy(g.position), g.velocity ? t.velocity.copy(g.velocity) : t.velocity.set(0, 0, 0), g.euler ? t.rotation.copy(g.euler) : t.rotation.set(0, 0, 0), t.isMoving = _?.isMoving || !1, t.isGrounded = _?.isOnTheGround || !1, t.speed = g.velocity ? g.velocity.length() : 0, t.height = 2, d.current = e, s && M$1(p.current, t) && u((e) => e + 1));
	}, {
		order: 10,
		label: "motions:player-position"
	}), l.current;
}
var de = (() => ({
	name: 64,
	color: 64,
	animation: 64
}))();
function H(e, t) {
	return t.slice(0, de[e]);
}
var fe = (() => class {
	constructor(e) {
		this.buckets = new Map(), this.rate = e, this.burst = Math.max(1, e);
	}
	allow(e, t) {
		let n = this.buckets.get(e);
		return n ? (n.tokens = Math.min(this.burst, n.tokens + (t - n.refilledAt) * this.rate / 1e3), n.refilledAt = t, n.tokens < 1 ? !1 : (--n.tokens, !0)) : (this.buckets.set(e, {
			tokens: this.burst - 1,
			refilledAt: t
		}), !0);
	}
	forget(e) {
		this.buckets.delete(e);
	}
	clear() {
		this.buckets.clear();
	}
})();
var pe = (() => (() => typeof document > "u" ? "https://page.invalid/" : document.baseURI))();
function U(e, t = pe()) {
	if (!e || e.length > 2048) return null;
	try {
		let n = new URL(e, t);
		return n.protocol === "https:" || n.protocol === "http:" ? n : null;
	} catch {
		return null;
	}
}
var he = (() => ((e) => typeof e != "object" || !e ? !1 : "text" in e && typeof e.text == "function"))();
var ge = (() => [
	"name",
	"color",
	"modelUrl",
	"animation"
])();
var _e = (() => 1e4)();
var ve = (() => 3e4)();
var ye = (() => 4e3)();
var be = (() => 65536)();
var xe = (() => 50)();
var Se = (() => class {
	constructor(e) {
		this.ws = null, this.players = new Map(), this.localPlayerId = null, this.isConnected = !1, this.isConnecting = !1, this.reconnectAttemptsUsed = 0, this.reconnectTimer = null, this.shouldReconnect = !1, this.pingTimer = null, this.lastPingSentAt = 0, this.lastPongAt = 0, this.retainedIds = new Set(), this.retainTimer = null, this.chatLimiter = new fe(4), this.lastUpdateSentAt = 0, this.pendingUpdate = null, this.updateFlushTimer = null, this.sentFields = {}, this.pendingChats = [], this.pendingAcks = new Map(), this.url = e.url, this.roomId = e.roomId, this.playerName = e.playerName, this.playerColor = e.playerColor, this.modelUrl = e.modelUrl, this.reconnectAttemptsMax = Math.max(0, Math.floor(e.reconnectAttempts ?? 0)), this.reconnectDelayMs = Math.max(0, Math.floor(e.reconnectDelay ?? 1e3)), this.pingIntervalMs = Math.max(0, Math.floor(e.pingInterval ?? 0)), this.updateRateLimitMs = Math.max(0, Math.floor(e.sendRateLimit ?? 0));
		let t = e.maxMessagesPerSecond ?? 0;
		this.peerLimiter = t > 0 ? new fe(t) : null, this.offlineQueueSize = Math.max(0, Math.floor(e.offlineQueueSize ?? 50)), this.enableAck = !!e.enableAck, this.reliableTimeoutMs = Math.max(0, Math.floor(e.reliableTimeout ?? 5e3)), this.reliableRetryCount = Math.max(0, Math.floor(e.reliableRetryCount ?? 0)), this.logLevel = e.logLevel ?? "none", this.logToConsole = e.logToConsole ?? !1, this.acceptModelUrl = e.acceptModelUrl, e.onConnect && (this.onConnect = e.onConnect), e.onDisconnect && (this.onDisconnect = e.onDisconnect), e.onWelcome && (this.onWelcome = e.onWelcome), e.onPlayerJoin && (this.onPlayerJoin = e.onPlayerJoin), e.onPlayerUpdate && (this.onPlayerUpdate = e.onPlayerUpdate), e.onPlayerLeave && (this.onPlayerLeave = e.onPlayerLeave), e.onChat && (this.onChat = e.onChat), e.onPing && (this.onPing = e.onPing), e.onReliableFailed && (this.onReliableFailed = e.onReliableFailed), e.onError && (this.onError = e.onError);
	}
	shouldLog(e) {
		if (!this.logToConsole) return !1;
		let t = {
			none: 0,
			error: 1,
			warn: 2,
			info: 3,
			debug: 4
		};
		return t[e] <= t[this.logLevel];
	}
	debug(e, ...t) {
		this.shouldLog("debug") && console.log(e, ...t);
	}
	info(e, ...t) {
		this.shouldLog("info") && console.info(e, ...t);
	}
	warn(e, ...t) {
		this.shouldLog("warn") && console.warn(e, ...t);
	}
	error(e, ...t) {
		this.shouldLog("error") && console.error(e, ...t);
	}
	getConnectionStatus() {
		return this.isConnected;
	}
	connect() {
		if (this.ws && this.ws.readyState === WebSocket.OPEN) {
			this.warn("[PlayerNetworkManager] Already connected");
			return;
		}
		if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
			this.warn("[PlayerNetworkManager] Already connecting");
			return;
		}
		if (this.isConnecting) {
			this.warn("[PlayerNetworkManager] Already connecting");
			return;
		}
		this.shouldReconnect = this.reconnectAttemptsMax > 0, this.clearReconnectTimer(), this.isConnecting = !0, this.info("[PlayerNetworkManager] Connecting WebSocket", this.url);
		let e;
		try {
			e = new WebSocket(this.url);
		} catch {
			this.isConnecting = !1, this.isConnected = !1, this.onError?.("WebSocket 연결 실패");
			return;
		}
		this.ws = e, e.onopen = () => {
			this.ws === e && (this.info("[PlayerNetworkManager] WebSocket connected"), this.isConnected = !0, this.isConnecting = !1, this.reconnectAttemptsUsed = 0, this.startPingLoop(), this.sentFields = {}, e.send(JSON.stringify({
				type: "Join",
				room_id: this.roomId,
				name: this.playerName,
				color: this.playerColor,
				...this.modelUrl ? { modelUrl: this.modelUrl } : {}
			})), this.resumePendingAcks(), this.flushOfflineQueue(), this.onConnect && this.onConnect());
		}, e.onmessage = (t) => {
			let n = (t) => {
				if (this.ws === e && e.readyState === WebSocket.OPEN) {
					if (t.length > 5242880) {
						this.onError?.("서버 메시지가 너무 큽니다");
						return;
					}
					try {
						let e = JSON.parse(t);
						if (!De(e)) {
							this.onError?.("서버 메시지 형식이 올바르지 않습니다");
							return;
						}
						this.handleServerMessage(e);
					} catch {
						this.onError?.("서버 메시지 파싱 실패");
					}
				}
			}, r = t.data;
			if (typeof r == "string") {
				n(r);
				return;
			}
			if (he(r)) {
				if ("size" in r && typeof r.size == "number" && r.size > 5242880) {
					this.onError?.("서버 메시지가 너무 큽니다");
					return;
				}
				r.text().then((e) => n(e)).catch(() => {
					this.ws === e && e.readyState === WebSocket.OPEN && this.onError?.("서버 메시지 수신 실패");
				});
				return;
			}
			if (r instanceof ArrayBuffer) {
				if (r.byteLength > 5242880) {
					this.onError?.("서버 메시지가 너무 큽니다");
					return;
				}
				try {
					n(new TextDecoder().decode(new Uint8Array(r)));
				} catch {
					this.onError?.("서버 메시지 디코딩 실패");
				}
			}
		}, e.onerror = (t) => {
			this.ws === e && (this.error("[PlayerNetworkManager] WebSocket error", t), this.isConnected = !1, this.isConnecting = !1, this.onError && this.onError("WebSocket 연결 에러"));
		}, e.onclose = (t) => {
			this.ws === e && (this.info("[PlayerNetworkManager] WebSocket closed", {
				code: t.code,
				reason: t.reason
			}), this.handleClosed(t.code));
		};
	}
	handleClosed(e) {
		this.isConnected = !1, this.isConnecting = !1, this.stopPingLoop(), this.pausePendingAcks(), this.localPlayerId = null, (e === 1e3 || e === 1001) && (this.shouldReconnect = !1);
		let t = this.tryReconnect();
		t ? this.retainPlayers() : this.clearPlayers(), this.onDisconnect?.({ reconnecting: t });
	}
	disconnect() {
		if (this.shouldReconnect = !1, this.clearReconnectTimer(), this.stopPingLoop(), this.clearUpdateFlushTimer(), this.clearAllPendingAcks(!0), this.pendingUpdate = null, this.pendingChats = [], !this.ws) {
			this.clearPlayers(), this.isConnected = !1, this.isConnecting = !1, this.localPlayerId = null, this.onDisconnect?.({ reconnecting: !1 });
			return;
		}
		let e = this.ws;
		if (Ce(e), e.readyState === WebSocket.OPEN) try {
			e.send(JSON.stringify({ type: "Leave" }));
		} catch {}
		try {
			e.close();
		} catch {}
		this.ws = null, this.clearPlayers(), this.isConnected = !1, this.isConnecting = !1, this.localPlayerId = null, this.onDisconnect?.({ reconnecting: !1 });
	}
	updateLocalPlayer(e) {
		this.pendingUpdate = this.pendingUpdate ? {
			...this.pendingUpdate,
			...e
		} : { ...e };
		let t = this.ws;
		if (!t || t.readyState !== WebSocket.OPEN) return;
		let n = Date.now(), r = t.bufferedAmount > be;
		if (!r && (this.updateRateLimitMs <= 0 || n - this.lastUpdateSentAt >= this.updateRateLimitMs)) {
			this.lastUpdateSentAt = n;
			let e = this.pendingUpdate;
			if (this.pendingUpdate = null, !e) return;
			this.sendUpdate(t, e);
			return;
		}
		if (this.updateFlushTimer) return;
		let i = r ? Math.max(this.updateRateLimitMs, xe) : Math.max(0, this.updateRateLimitMs - (n - this.lastUpdateSentAt));
		this.updateFlushTimer = setTimeout(() => {
			this.updateFlushTimer = null;
			let e = this.pendingUpdate;
			e && this.updateLocalPlayer(e);
		}, i);
	}
	sendUpdate(e, t) {
		let n = this.sentFields;
		for (let e of ge) t[e] === n[e] && delete t[e];
		if (Object.keys(t).length !== 0) {
			e.send(JSON.stringify({
				type: "Update",
				state: t
			}));
			for (let e of ge) {
				let r = t[e];
				r !== void 0 && (n[e] = r);
			}
		}
	}
	sendChat(e, t) {
		let n = String(e ?? "").trim().slice(0, 200);
		if (!n) return;
		let r = this.ws;
		if (!r || r.readyState !== WebSocket.OPEN) {
			if (this.offlineQueueSize <= 0) return;
			this.pendingChats.length >= this.offlineQueueSize && this.pendingChats.shift(), t?.range === void 0 ? this.pendingChats.push({ text: n }) : this.pendingChats.push({
				text: n,
				range: t.range
			});
			return;
		}
		let i = {
			type: "Chat",
			text: n,
			...t?.range === void 0 ? {} : { range: t.range }
		};
		if (this.enableAck) {
			this.sendReliable(i);
			return;
		}
		r.send(JSON.stringify(i));
	}
	handleServerMessage(e) {
		switch (this.debug("[PlayerNetworkManager] Server message", e.type, e), e.type) {
			case "Ack":
				typeof e.ackId == "string" && e.ackId && this.ackReceived(e.ackId);
				break;
			case "Pong":
				if (this.lastPongAt = Date.now(), typeof e.ts == "number" && e.ts > 0) {
					let t = Math.max(0, Date.now() - e.ts);
					this.onPing?.(t);
				} else if (this.lastPingSentAt > 0) {
					let e = Math.max(0, Date.now() - this.lastPingSentAt);
					this.onPing?.(e);
				}
				break;
			case "Welcome": {
				this.localPlayerId = e.client_id;
				let t;
				if (e.room_state) {
					t = {};
					for (let [n, r] of Object.entries(e.room_state)) t[n] = this.completePlayerState(r);
				}
				if (this.onWelcome?.(this.localPlayerId, t), this.releaseRetained(t), t) for (let [e, n] of Object.entries(t)) {
					if (e === this.localPlayerId) continue;
					let t = this.players.has(e);
					this.players.set(e, n), t ? this.onPlayerUpdate?.(e, n) : this.onPlayerJoin?.(e, n);
				}
				break;
			}
			case "PlayerJoined":
				if (this.debug("[PlayerNetworkManager] PlayerJoined", e.client_id), e.client_id !== this.localPlayerId) {
					let t = this.completePlayerState(e.state);
					this.players.set(e.client_id, t), this.onPlayerJoin && this.onPlayerJoin(e.client_id, t);
				}
				break;
			case "PlayerLeft":
				this.debug("[PlayerNetworkManager] PlayerLeft", e.client_id), this.players.delete(e.client_id), this.peerLimiter?.forget(e.client_id), this.chatLimiter.forget(e.client_id), this.onPlayerLeave && this.onPlayerLeave(e.client_id);
				break;
			case "PlayerUpdate":
				if (this.debug("[PlayerNetworkManager] PlayerUpdate", e.client_id), e.client_id === this.localPlayerId || !this.allowPeerMessage(e.client_id)) break;
				{
					let t = this.copyPlayerState(e.state), n = this.players.get(e.client_id);
					if (n) {
						let r = {
							...n,
							...t
						};
						this.players.set(e.client_id, r), this.onPlayerUpdate?.(e.client_id, r);
						break;
					}
					let r = this.completePlayerState(t);
					this.players.set(e.client_id, r), this.onPlayerJoin?.(e.client_id, r), this.onPlayerUpdate?.(e.client_id, r);
				}
				break;
			case "Chat":
				if (!this.allowPeerMessage(e.client_id) || !this.chatLimiter.allow(e.client_id, Date.now())) break;
				this.onChat?.(e.client_id, e.text.slice(0, 200), e.timestamp);
		}
	}
	allowPeerMessage(e) {
		return this.peerLimiter?.allow(e, Date.now()) ?? !0;
	}
	copyPlayerState(e) {
		let t = {};
		if (typeof e.name == "string" && (t.name = H("name", e.name)), typeof e.color == "string" && (t.color = H("color", e.color)), typeof e.animation == "string" && (t.animation = H("animation", e.animation)), typeof e.modelUrl == "string" && U(e.modelUrl) && (this.acceptModelUrl?.(e.modelUrl) ?? !0) && (t.modelUrl = e.modelUrl), e.position && (t.position = [
			e.position[0],
			e.position[1],
			e.position[2]
		]), e.rotation) {
			let [n, r, i, a] = e.rotation, o = Math.hypot(n, r, i, a);
			t.rotation = [
				n / o,
				r / o,
				i / o,
				a / o
			];
		}
		return e.velocity && (t.velocity = [
			e.velocity[0],
			e.velocity[1],
			e.velocity[2]
		]), typeof e.t == "number" && Number.isFinite(e.t) && e.t >= 0 && e.t < 0x9184e72a000 && (t.t = e.t), t;
	}
	completePlayerState(e) {
		return {
			name: "Player",
			color: "#ffffff",
			position: [
				0,
				0,
				0
			],
			rotation: [
				1,
				0,
				0,
				0
			],
			...this.copyPlayerState(e)
		};
	}
	setCallbacks(e) {
		e.onConnect && (this.onConnect = e.onConnect), e.onDisconnect && (this.onDisconnect = e.onDisconnect), e.onWelcome && (this.onWelcome = e.onWelcome), e.onPlayerJoin && (this.onPlayerJoin = e.onPlayerJoin), e.onPlayerUpdate && (this.onPlayerUpdate = e.onPlayerUpdate), e.onPlayerLeave && (this.onPlayerLeave = e.onPlayerLeave), e.onChat && (this.onChat = e.onChat), e.onPing && (this.onPing = e.onPing), e.onReliableFailed && (this.onReliableFailed = e.onReliableFailed), e.onError && (this.onError = e.onError);
	}
	getPlayers() {
		return new Map(this.players);
	}
	clearReconnectTimer() {
		this.reconnectTimer &&= (clearTimeout(this.reconnectTimer), null);
	}
	startPingLoop() {
		this.lastPingSentAt = 0, this.lastPongAt = 0, !(this.pingIntervalMs <= 0) && (this.stopPingLoop(), this.pingTimer = setInterval(() => {
			let e = this.ws;
			if (!e || e.readyState !== WebSocket.OPEN) return;
			if (this.lastPongAt > 0 && this.lastPongAt < this.lastPingSentAt) {
				this.abandonSocket(e);
				return;
			}
			let t = Date.now();
			this.lastPingSentAt = t;
			try {
				e.send(JSON.stringify({
					type: "Ping",
					ts: t
				}));
			} catch {}
		}, this.pingIntervalMs));
	}
	stopPingLoop() {
		this.pingTimer &&= (clearInterval(this.pingTimer), null);
	}
	abandonSocket(e) {
		this.warn("[PlayerNetworkManager] Pong timeout; reconnecting"), Ce(e);
		try {
			e.close(ye, "pong timeout");
		} catch {}
		this.handleClosed(ye);
	}
	retainPlayers() {
		for (let e of this.players.keys()) this.retainedIds.add(e);
		this.retainTimer || this.retainedIds.size === 0 || (this.retainTimer = setTimeout(() => {
			this.retainTimer = null, this.releaseRetained();
		}, _e));
	}
	releaseRetained(e) {
		this.clearRetainTimer();
		for (let t of this.retainedIds) e && Object.hasOwn(e, t) && t !== this.localPlayerId || this.players.delete(t) && this.onPlayerLeave?.(t);
		this.retainedIds.clear();
	}
	clearRetainTimer() {
		this.retainTimer &&= (clearTimeout(this.retainTimer), null);
	}
	clearPlayers() {
		this.clearRetainTimer(), this.retainedIds.clear(), this.players.clear(), this.peerLimiter?.clear(), this.chatLimiter.clear();
	}
	clearUpdateFlushTimer() {
		this.updateFlushTimer &&= (clearTimeout(this.updateFlushTimer), null);
	}
	flushOfflineQueue() {
		let e = this.ws;
		if (e && e.readyState === WebSocket.OPEN) {
			if (this.pendingChats.length > 0) {
				let t = this.pendingChats;
				this.pendingChats = [];
				for (let n of t) try {
					let t = {
						type: "Chat",
						text: n.text,
						...n.range === void 0 ? {} : { range: n.range }
					};
					this.enableAck ? this.sendReliable(t) : e.send(JSON.stringify(t));
				} catch {
					this.offlineQueueSize > 0 && (this.pendingChats = t.slice(t.indexOf(n)));
					break;
				}
			}
			if (this.pendingUpdate) {
				let e = this.pendingUpdate;
				this.pendingUpdate = null, this.updateLocalPlayer(e);
			}
		}
	}
	tryReconnect() {
		if (!this.shouldReconnect || this.reconnectAttemptsMax <= 0 || this.reconnectAttemptsUsed >= this.reconnectAttemptsMax || this.isConnecting) return !1;
		let e = this.reconnectAttemptsUsed + 1, t = this.reconnectDelayMs || 0, n = Math.min(ve, t * 2 ** this.reconnectAttemptsUsed), r = Math.floor(n * (.5 + Math.random() * .5));
		return this.reconnectAttemptsUsed = e, this.warn("[PlayerNetworkManager] Reconnecting...", {
			attempt: e,
			delay: r
		}), this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null, this.shouldReconnect && this.connect();
		}, r), !0;
	}
	sendReliable(e) {
		let t = this.ws;
		if (!t || t.readyState !== WebSocket.OPEN) return;
		let n = n$3("ack"), r = String(e.type ?? "Unknown"), i = JSON.stringify({
			...e,
			ackId: n
		});
		t.send(i), this.trackPendingAck({
			ackId: n,
			raw: i,
			messageType: r
		});
	}
	trackPendingAck(e) {
		this.enableAck && (this.stopAckTimer(e.ackId), this.pendingAcks.set(e.ackId, {
			raw: e.raw,
			messageType: e.messageType,
			retriesLeft: this.reliableRetryCount,
			timer: null
		}), this.scheduleAckTimeout(e.ackId));
	}
	scheduleAckTimeout(e) {
		if (!this.enableAck) return;
		let t = this.pendingAcks.get(e);
		t && (this.reliableTimeoutMs <= 0 || (t.timer = setTimeout(() => {
			let t = this.pendingAcks.get(e);
			if (!t) return;
			let n = this.ws;
			if (!n || n.readyState !== WebSocket.OPEN) {
				t.timer = null;
				return;
			}
			if (t.retriesLeft <= 0) {
				this.pendingAcks.delete(e), this.onReliableFailed?.({
					ackId: e,
					messageType: t.messageType
				});
				return;
			}
			--t.retriesLeft;
			try {
				n.send(t.raw);
			} catch {
				t.timer = null;
				return;
			}
			this.scheduleAckTimeout(e);
		}, this.reliableTimeoutMs)));
	}
	stopAckTimer(e) {
		let t = this.pendingAcks.get(e);
		t && t.timer && (clearTimeout(t.timer), t.timer = null);
	}
	ackReceived(e) {
		this.pendingAcks.get(e) && (this.stopAckTimer(e), this.pendingAcks.delete(e));
	}
	pausePendingAcks() {
		for (let [e, t] of this.pendingAcks.entries()) t.timer &&= (clearTimeout(t.timer), null), this.enableAck || this.pendingAcks.delete(e);
	}
	resumePendingAcks() {
		if (!this.enableAck) return;
		let e = this.ws;
		if (e && e.readyState === WebSocket.OPEN) for (let [t, n] of this.pendingAcks.entries()) {
			try {
				e.send(n.raw);
			} catch {
				continue;
			}
			this.scheduleAckTimeout(t);
		}
	}
	clearAllPendingAcks(e) {
		for (let [t, n] of this.pendingAcks.entries()) n.timer && clearTimeout(n.timer), n.timer = null, e && this.pendingAcks.delete(t);
		e && this.pendingAcks.clear();
	}
})();
function Ce(e) {
	e.onopen = null, e.onmessage = null, e.onerror = null, e.onclose = null;
}
function we(e, t) {
	return Array.isArray(e) && e.length === t && e.every((e) => typeof e == "number" && Math.abs(e) <= 1e5);
}
function Te(e) {
	return we(e, 4) && Math.hypot(...e) > 2 ** -52;
}
function Ee(e, t) {
	if (!e$2(e)) return !1;
	for (let t of [
		"name",
		"color",
		"animation",
		"modelUrl"
	]) if (t in e && typeof e[t] != "string") return !1;
	return "position" in e && !we(e.position, 3) || "rotation" in e && !Te(e.rotation) || "velocity" in e && !we(e.velocity, 3) ? !1 : t || [
		"name",
		"color",
		"position",
		"rotation"
	].every((t) => t in e);
}
function De(e) {
	if (!e$2(e)) return !1;
	if (e.type === "Ack") return typeof e.ackId == "string" && e.ackId.length > 0;
	if (e.type === "Pong") return e.ts === void 0 || typeof e.ts == "number" && Number.isFinite(e.ts);
	if (typeof e.client_id != "string" || !e.client_id.trim()) return !1;
	switch (e.type) {
		case "Welcome": return e.room_state === void 0 || e$2(e.room_state) && Object.entries(e.room_state).every(([e, t]) => e.trim().length > 0 && Ee(t, !1));
		case "PlayerJoined": return Ee(e.state, !1);
		case "PlayerUpdate": return Ee(e.state, !0);
		case "PlayerLeft": return !0;
		case "Chat": return typeof e.text == "string" && typeof e.timestamp == "number" && Number.isFinite(e.timestamp);
		default: return !1;
	}
}
var Oe = (() => 1e-4)();
var W = (() => .001)();
var ke = (() => .0025)();
var Ae = (() => 1e3)();
var G = (() => ((e, t) => Math.round(e * t) / t))();
function je(e, t) {
	return Math.abs(e.x - t.x) > W || Math.abs(e.y - t.y) > W || Math.abs(e.z - t.z) > W || Math.abs(e.w - t.w) > W;
}
var Me = (() => class {
	constructor(e) {
		this.lastPosition = new n$4.Vector3(), this.lastRotation = new n$4.Quaternion(), this.lastVelocity = new n$4.Vector3(), this.lastAnimation = "idle", this.velocity = new n$4.Vector3(), this.lastUpdateTime = 0, this.hasSentSnapshot = !1, this.tempPos = new n$4.Vector3(), this.tempRot = new n$4.Quaternion(), this.tempSendRot = new n$4.Quaternion(), this.tempEuler = new n$4.Euler(), this.lastBodyRotation = new n$4.Quaternion(), this.scratchUpdate = {
			name: "",
			color: "",
			position: [
				0,
				0,
				0
			],
			rotation: [
				1,
				0,
				0,
				0
			],
			animation: "idle",
			velocity: [
				0,
				0,
				0
			],
			t: 0
		}, this.config = e;
	}
	trackPosition(e, t, n, r, i, a, o = !1) {
		if (!e.current) return null;
		let s = Date.now(), c = e.current.translation(), l = e.current.rotation();
		this.tempPos.set(c.x, c.y, c.z), this.tempRot.set(l.x, l.y, l.z, l.w);
		let u = o ? null : e.current.linvel();
		if (o) this.velocity.set(0, 0, 0);
		else if (u) this.velocity.set(u.x, u.y, u.z);
		else {
			let e = (s - this.lastUpdateTime) / 1e3;
			e > 0 && this.velocity.set((c.x - this.lastPosition.x) / e, (c.y - this.lastPosition.y) / e, (c.z - this.lastPosition.z) / e);
		}
		let d = this.velocity.length(), f = typeof i == "string" ? i.trim() : "", p = this.config.velocityThreshold, m = this.config.velocityThreshold * .6, h = this.lastAnimation === "run" ? d < m ? "idle" : "run" : d > p ? "run" : "idle", g = o ? "idle" : f.length > 0 ? f : h;
		this.tempSendRot.copy(this.tempRot), a ? this.tempSendRot.copy(a).normalize() : Math.hypot(this.velocity.x, this.velocity.z) > .05 ? (this.tempEuler.set(0, Math.atan2(this.velocity.x, this.velocity.z), 0, "YXZ"), this.tempSendRot.setFromEuler(this.tempEuler)) : this.hasSentSnapshot && !je(this.lastBodyRotation, this.tempRot) && this.tempSendRot.copy(this.lastRotation);
		let _ = this.scratchUpdate;
		return !(!this.hasSentSnapshot || this.lastPosition.distanceToSquared(this.tempPos) > Oe || je(this.lastRotation, this.tempSendRot) || this.lastVelocity.distanceToSquared(this.velocity) > ke || this.lastAnimation !== g || _.name !== t || _.color !== n || _.modelUrl !== r) && s - this.lastUpdateTime < Ae ? null : (_.name = t, _.color = n, _.position[0] = G(c.x, 1e3), _.position[1] = G(c.y, 1e3), _.position[2] = G(c.z, 1e3), _.rotation[0] = G(this.tempSendRot.w, 1e4), _.rotation[1] = G(this.tempSendRot.x, 1e4), _.rotation[2] = G(this.tempSendRot.y, 1e4), _.rotation[3] = G(this.tempSendRot.z, 1e4), _.animation = g, _.velocity[0] = G(this.velocity.x, 100), _.velocity[1] = G(this.velocity.y, 100), _.velocity[2] = G(this.velocity.z, 100), _.modelUrl = r, _.t = Math.round(performance.now()), this.lastPosition.copy(this.tempPos), this.lastRotation.copy(this.tempSendRot), this.lastBodyRotation.copy(this.tempRot), this.lastVelocity.copy(this.velocity), this.lastAnimation = g, this.lastUpdateTime = s, this.hasSentSnapshot = !0, _);
	}
	updateConfig(e) {
		this.config = {
			...this.config,
			...e
		};
	}
	reset() {
		this.lastPosition.set(0, 0, 0), this.lastRotation.set(0, 0, 0, 1), this.lastVelocity.set(0, 0, 0), this.lastAnimation = "idle", this.velocity.set(0, 0, 0), this.lastUpdateTime = 0, this.hasSentSnapshot = !1, this.lastBodyRotation.identity();
	}
})();
var K = (() => class e extends Map {
	constructor(t) {
		super(t ?? []), this.channel = t instanceof e ? t.channel : {
			latest: new Map(this),
			listeners: new Map()
		};
	}
	get(e) {
		if (super.has(e)) return this.channel.latest.get(e) ?? super.get(e);
	}
	set(e, t) {
		return super.set(e, t), this.channel?.latest.set(e, t), this;
	}
	delete(e) {
		let t = super.delete(e);
		return t && this.channel.latest.delete(e), t;
	}
	clear() {
		for (let e of super.keys()) this.channel.latest.delete(e);
		super.clear();
	}
	publish(e, t) {
		return super.has(e) ? (this.set(e, t), this.notify(e), !0) : !1;
	}
	subscribePlayer(e, t) {
		let n = this.channel.listeners.get(e);
		return n || (n = new Set(), this.channel.listeners.set(e, n)), n.add(t), () => {
			let n = this.channel.listeners.get(e);
			n && (n.delete(t), n.size === 0 && this.channel.listeners.delete(e));
		};
	}
	notify(e) {
		let t = this.channel.listeners.get(e);
		if (t) for (let e of t) e();
	}
})();
var Fe = (() => 250)();
function Ie$1(e) {
	let { config: t, characterUrl: n, rigidBodyRef: r } = e, i = Le((e) => e.mode?.type ?? "character"), a = ma(), s = useMemo(() => new Quaternion(), []), c = useRef(e.visualRotationRef);
	c.current = e.visualRotationRef;
	let u = useRef(a);
	u.current = a;
	let d = useRef(new K()), f = useRef(null), [p, m] = useState(() => ({
		isConnected: !1,
		connectionStatus: "disconnected",
		players: d.current,
		localPlayerId: null,
		roomId: null,
		error: null,
		ping: 0,
		lastUpdate: 0
	})), h = useCallback(() => {
		f.current !== null && (clearTimeout(f.current), f.current = null);
	}, []), g = useCallback((e, t) => {
		d.current = e, h(), m((n) => ({
			...n,
			...t,
			players: e,
			lastUpdate: Date.now()
		}));
	}, [h]), _ = useCallback(() => {
		f.current === null && (f.current = setTimeout(() => {
			f.current = null, m((e) => ({
				...e,
				lastUpdate: Date.now()
			}));
		}, Fe));
	}, []), v = useCallback((e, t) => {
		let n = d.current;
		if (n.publish(e, t)) {
			_();
			return;
		}
		let r = new K(n);
		r.set(e, t), g(r);
	}, [g, _]), y = useRef(null), b = useRef(null), x = useRef(null), S = useRef(null), C = useRef({}), [w, T] = useState(t.tracking.updateRate), E = useRef(p), D = useRef(i), O = useRef(n);
	O.current = n, useEffect(() => {
		E.current = p;
	}, [p]), useEffect(() => {
		D.current = i;
	}, [i]);
	let [A, j] = useState(() => new Map());
	useEffect(() => {
		if (A.size === 0) return;
		let e = Infinity;
		for (let t of A.values()) e = Math.min(e, t.expiresAt);
		let t = window.setTimeout(() => {
			let e = Date.now();
			j((t) => {
				let n = new Map(t);
				for (let [t, r] of n) r.expiresAt <= e && n.delete(t);
				return n;
			});
		}, Math.max(0, e - Date.now()));
		return () => window.clearTimeout(t);
	}, [A]), useEffect(() => {
		r && (S.current = r);
	}, [r]), useEffect(() => {
		delete C.current.tracking;
		let e = {
			updateRate: t.tracking.updateRate,
			velocityThreshold: t.tracking.velocityThreshold,
			sendRateLimit: t.tracking.sendRateLimit
		};
		x.current ? x.current.updateConfig(e) : x.current = new Me(e), T(e.updateRate);
	}, [
		t.tracking.updateRate,
		t.tracking.velocityThreshold,
		t.tracking.sendRateLimit
	]);
	let M = useCallback((e) => {
		b.current && b.current.disconnect(), r && (S.current = r), y.current = {
			playerName: e.playerName,
			playerColor: e.playerColor,
			...e.characterUrl ? { characterUrl: e.characterUrl } : {}
		};
		let n = e.characterUrl || O.current;
		m((t) => ({
			...t,
			connectionStatus: "connecting",
			error: null,
			roomId: e.roomId
		}));
		let i = {
			...t,
			...C.current
		}, a = new Se({
			url: i.websocket.url,
			roomId: e.roomId,
			playerName: e.playerName,
			playerColor: e.playerColor,
			...n ? { modelUrl: n } : {},
			reconnectAttempts: i.websocket.reconnectAttempts,
			reconnectDelay: i.websocket.reconnectDelay,
			pingInterval: i.websocket.pingInterval,
			sendRateLimit: i.tracking.sendRateLimit,
			maxMessagesPerSecond: i.enableRateLimit ? i.maxMessagesPerSecond : 0,
			enableAck: i.enableAck,
			reliableTimeout: i.reliableTimeout,
			reliableRetryCount: i.reliableRetryCount,
			logLevel: i.logLevel,
			logToConsole: i.logToConsole,
			onConnect: () => {
				x.current?.reset(), m((e) => ({
					...e,
					isConnected: !0,
					connectionStatus: "connected",
					error: null,
					lastUpdate: Date.now()
				}));
			},
			onWelcome: (e) => {
				m((t) => ({
					...t,
					localPlayerId: e,
					lastUpdate: Date.now()
				}));
			},
			onDisconnect: (e) => {
				if (e?.reconnecting) {
					m((e) => ({
						...e,
						isConnected: !1,
						connectionStatus: "connecting",
						localPlayerId: null,
						lastUpdate: Date.now()
					}));
					return;
				}
				g(new K(), {
					isConnected: !1,
					connectionStatus: "disconnected",
					localPlayerId: null
				});
			},
			onPlayerJoin: v,
			onPlayerUpdate: v,
			onPlayerLeave: (e) => {
				let t = d.current;
				if (!t.has(e)) return;
				let n = new K(t);
				n.delete(e), g(n), n.notify(e);
			},
			onChat: (e, t, n) => {
				j((n) => {
					let r = new Map(n);
					return r.set(e, {
						text: t,
						expiresAt: Date.now() + 2500
					}), r;
				});
			},
			onPing: (e) => {
				m((t) => ({
					...t,
					ping: e,
					lastUpdate: Date.now()
				}));
			},
			onError: (e) => {
				m((t) => ({
					...t,
					connectionStatus: "error",
					error: e,
					lastUpdate: Date.now()
				}));
			}
		});
		b.current = a, a.connect();
	}, [
		t.websocket.url,
		t.websocket.reconnectAttempts,
		t.websocket.reconnectDelay,
		t.websocket.pingInterval,
		t.tracking.sendRateLimit,
		t.enableRateLimit,
		t.maxMessagesPerSecond,
		t.logLevel,
		t.logToConsole,
		t.enableAck,
		t.reliableTimeout,
		t.reliableRetryCount,
		r,
		v,
		g
	]), N = useCallback(() => {
		b.current?.disconnect(), x.current?.reset(), S.current = null, j(new Map()), g(new K(), {
			isConnected: !1,
			connectionStatus: "disconnected",
			localPlayerId: null,
			roomId: null,
			error: null
		});
	}, [g]), ee = useCallback((e) => {
		S.current = e;
	}, []), I = useCallback(() => {
		S.current = null, x.current?.reset();
	}, []), te = useCallback((e) => {
		C.current = {
			...C.current,
			...e
		}, e.tracking && (x.current?.updateConfig(e.tracking), T(e.tracking.updateRate));
	}, []), ne = useCallback((e, n) => {
		let r = b.current;
		if (!r) return;
		r.sendChat(e, { range: n?.range ?? C.current.proximityRange ?? t.proximityRange });
		let a = p.localPlayerId;
		if (!a) return;
		let o = n?.ttlMs ?? 2500, s = String(e ?? "").trim().slice(0, 200);
		s && j((e) => {
			let t = new Map(e);
			return t.set(a, {
				text: s,
				expiresAt: Date.now() + o
			}), t;
		});
	}, [p.localPlayerId, t.proximityRange]);
	useEffect(() => {
		if (!p.isConnected) return;
		let e = Math.max(15, Math.floor(1e3 / Math.max(1, w))), t = window.setInterval(() => {
			if (!E.current.isConnected || !b.current || !x.current || !S.current?.current || !y.current) return;
			let { playerName: e, playerColor: t, characterUrl: r } = y.current, a = u.current?.snapshot(D.current), o = a?.isPlaying ? a.currentAnimation : void 0, l = c.current?.current, d = l ? l.getWorldQuaternion(s) : void 0, p = x.current.trackPosition(S.current, e, t, r || n, o, d, typeof document < "u" && document.visibilityState === "hidden");
			if (p) {
				let { modelUrl: e, ...t } = p;
				b.current.updateLocalPlayer(e ? {
					...t,
					modelUrl: e
				} : t);
			}
		}, e);
		return () => window.clearInterval(t);
	}, [
		p.isConnected,
		n,
		w,
		s
	]), useEffect(() => () => {
		b.current?.disconnect(), h();
	}, [h]);
	let re = useMemo(() => {
		let e = new Map();
		return A.forEach((t, n) => {
			e.set(n, t.text);
		}), e;
	}, [A]), B = p.localPlayerId ? A.get(p.localPlayerId)?.text ?? null : null;
	return {
		...p,
		connect: M,
		disconnect: N,
		startTracking: ee,
		stopTracking: I,
		updateConfig: te,
		sendChat: ne,
		speechByPlayerId: re,
		localSpeechText: B
	};
}
var Ft = (() => Object.freeze({
	proximityRange: 10,
	reliableRetryCount: 3,
	reliableTimeout: 5e3,
	enableAck: !0,
	logLevel: "warn",
	logToConsole: !0,
	enableRateLimit: !0,
	maxMessagesPerSecond: 100
}))();
var It = (() => ({
	...Ft,
	websocket: {
		url: "ws://localhost:8090",
		reconnectAttempts: 5,
		reconnectDelay: 1e3,
		pingInterval: 3e4
	},
	tracking: {
		updateRate: 20,
		velocityThreshold: .5,
		sendRateLimit: 50,
		interpolationSpeed: .15
	},
	rendering: {
		nameTagHeight: 3.5,
		nameTagSize: .5,
		characterScale: 1
	}
}))();
function i_() {
	return Wt((e) => e.current);
}
function a_(e = !0) {
	let t = oe(), n = Gt();
	useEffect(() => {
		if (e) return t.register("interaction.activate", {
			key: () => n.getState().current?.key,
			execute: () => n.getState().activateCurrent()
		});
	}, [
		t,
		n,
		e
	]);
}
function o_({ throttleMs: e = 80 } = {}) {
	let { position: t } = P$2({ reactive: !1 }), n = Gt();
	return M("postPhysics", (r, i) => {
		n.getState().track(t, i, e);
	}, {
		order: 10,
		label: "interactions:tracker"
	}), null;
}
function s_() {
	let e = is(), [t, n] = useState(() => ({
		keyboard: e.getKeyboard(),
		mouse: e.getMouse()
	}));
	useEffect(() => (n({
		keyboard: e.getKeyboard(),
		mouse: e.getMouse()
	}), e.subscribe?.((e) => {
		n({
			keyboard: e.keyboard,
			mouse: e.mouse
		});
	})), [e]);
	let r = useCallback((t) => {
		e.updateKeyboard(t), e.subscribe || n({
			keyboard: e.getKeyboard(),
			mouse: e.getMouse()
		});
	}, [e]), i = useCallback((t) => {
		e.updateMouse(t), e.subscribe || n({
			keyboard: e.getKeyboard(),
			mouse: e.getMouse()
		});
	}, [e]), a = useCallback((e) => {
		i(e);
	}, [i]);
	return {
		keyboard: t.keyboard,
		mouse: t.mouse,
		updateKeyboard: r,
		updateMouse: i,
		dispatchInput: a
	};
}
function U_({ id: e, center: t, size: n }) {
	let r$10 = r()?.gameplayAreas, [i, a, o] = t, [s, c, l] = n;
	return useEffect(() => r$10?.register({
		id: e,
		center: [
			i,
			a,
			o
		],
		size: [
			s,
			c,
			l
		]
	}), [
		r$10,
		e,
		i,
		a,
		o,
		s,
		c,
		l
	]), null;
}
var mv = (() => ({
	info: {
		bg: "rgba(20,30,50,0.55)",
		ring: "#7aa6ff",
		icon: "i"
	},
	success: {
		bg: "rgba(20,40,30,0.55)",
		ring: "#7adf90",
		icon: "+"
	},
	warn: {
		bg: "rgba(50,40,20,0.55)",
		ring: "#ffd84a",
		icon: "!"
	},
	error: {
		bg: "rgba(50,20,20,0.55)",
		ring: "#ff7a7a",
		icon: "x"
	},
	reward: {
		bg: "rgba(40,30,10,0.55)",
		ring: "#ffc24a",
		icon: "*"
	},
	mail: {
		bg: "rgba(30,20,40,0.55)",
		ring: "#cf9aff",
		icon: "M"
	}
}))();
function hv({ position: e = "top-right", max: t = 5 }) {
	let n = T((e) => e.toasts), r = T((e) => e.dismiss);
	useEffect(() => {
		if (!n.length) return;
		let e = n.map((e) => window.setTimeout(() => r(e.id), Math.max(0, e.createdAt + Math.max(500, e.durationMs) - Date.now())));
		return () => {
			e.forEach((e) => window.clearTimeout(e));
		};
	}, [n, r]);
	let i = e === "top-center" ? {
		top: "var(--gaesup-toast-top, 64px)",
		left: "50%",
		transform: "translateX(-50%)"
	} : {
		top: "var(--gaesup-toast-top, 64px)",
		right: 12
	}, a = n.slice(-t);
	return jsxs("div", {
		role: "log",
		"aria-label": "알림",
		"aria-live": "polite",
		style: {
			position: "fixed",
			zIndex: "var(--gaesup-z-toast, 140)",
			display: "flex",
			flexDirection: "column",
			gap: 8,
			pointerEvents: "none",
			bottom: "var(--gaesup-toast-bottom, auto)",
			...i
		},
		children: [a.map((e) => {
			let t = mv[e.kind];
			return jsxs("div", {
				style: {
					boxSizing: "border-box",
					minWidth: "min(220px, calc(100vw - 24px))",
					maxWidth: "min(360px, calc(100vw - 24px))",
					overflowWrap: "anywhere",
					padding: "9px 14px",
					borderRadius: 12,
					background: `var(--gaesup-toast-${e.kind}, ${t.bg})`,
					color: "var(--gaesup-ui-text, #f3f4f8)",
					fontFamily: "var(--gaesup-ui-font, 'Pretendard', system-ui, sans-serif)",
					fontSize: 13,
					fontWeight: 500,
					display: "flex",
					alignItems: "center",
					gap: 10,
					border: `1px solid ${t.ring}55`,
					boxShadow: "0 8px 22px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.05)",
					backdropFilter: "var(--gaesup-ui-blur, blur(18px) saturate(140%))",
					WebkitBackdropFilter: "var(--gaesup-ui-blur, blur(18px) saturate(140%))",
					animation: "gaesup-toast-in 220ms ease-out both"
				},
				children: [jsx("span", {
					"aria-hidden": "true",
					style: {
						display: "inline-flex",
						alignItems: "center",
						justifyContent: "center",
						width: 22,
						height: 22,
						borderRadius: 6,
						background: t.ring,
						color: "#1a1a1a",
						fontWeight: 700
					},
					children: e.icon ?? t.icon
				}), jsx("span", { children: e.text })]
			}, e.id);
		}), jsx("style", { children: "@keyframes gaesup-toast-in {\n        0% { opacity: 0; transform: translateY(-6px); }\n        100% { opacity: 1; transform: translateY(0); }\n      }" })]
	});
}
function Nv() {
	return E$4((e) => e.time);
}
var uy = (() => [
	0,
	2,
	4,
	5,
	7,
	9,
	11
])();
var dy = (() => [
	0,
	2,
	3,
	5,
	7,
	8,
	10
])();
function fy(e) {
	return e === "rain" || e === "storm" || e === "snow" ? dy : uy;
}
function py(e) {
	return e < 6 ? "night" : e < 10 ? "dawn" : e < 18 ? "day" : e < 22 ? "dusk" : "night";
}
function my(e, t) {
	let n = py(e), r = fy(t), i = n === "night" ? 174.6 : n === "dawn" ? 220 : n === "dusk" ? 196 : 261.6, a = n === "day" ? 700 : 950, o = [
		r[0],
		r[2],
		r[4],
		r[2],
		r[0],
		r[3],
		r[1],
		r[4]
	];
	return {
		id: `bgm.${n}.${t ?? "unknown"}`,
		baseFreq: i,
		intervalMs: a,
		pattern: o,
		volume: t === "storm" ? .6 : 1
	};
}
var hy = (() => new WeakMap())();
function gy(e, t, n, r) {
	let i = hy.get(e);
	i || (i = new WeakMap(), hy.set(e, i));
	let a = i.get(t);
	a || (a = new WeakMap(), i.set(t, a));
	let o = a.get(n);
	if (!o) {
		let i, s = !0, c = () => {
			if (!s || r?.isRestoring()) return;
			let a = t.getState(), o = n.getState().current, c = my(a.time.hour, o?.kind);
			e.getState().currentBgmId !== c.id && (i = e.getState().bgmRevision + 1, e.getState().playBgm(c));
		}, l = t.subscribe((e, t) => {
			e.time.hour !== t.time.hour && c();
		}), u = n.subscribe((e, t) => {
			e.current?.kind !== t.current?.kind && c();
		}), d = r?.registerRestoreGuard(() => c);
		c(), o = {
			owners: 0,
			dispose: () => {
				s = !1, l(), u(), d?.(), e.getState().bgmRevision === i && e.getState().stopBgm();
			}
		}, a.set(n, o);
	}
	let s = o;
	s.owners++;
	let c = !1;
	return () => {
		c || (c = !0, --s.owners === 0 && (a.delete(n), s.dispose()));
	};
}
function _y(e = !0) {
	let t = r(), n = i$10(), r$13 = z(), i = m$4(), a = D$3();
	useEffect(() => {
		if (!(!e || t && !t.isActive())) return gy(r$13, a, i, t?.save);
	}, [
		e,
		a,
		i,
		r$13,
		t,
		n
	]);
}
var SS = (() => ({
	fps: 0,
	avgMs: 0,
	p50Ms: 0,
	p95Ms: 0,
	maxMs: 0
}))();
function CS(e, t) {
	if (!e.length || t <= 0) return SS;
	let n = [...e].sort((e, t) => e - t), r = (e) => n[Math.min(n.length - 1, Math.floor(e * n.length))], i = n.reduce((e, t) => e + t, 0);
	return {
		fps: e.length * 1e3 / t,
		avgMs: i / n.length,
		p50Ms: r(.5),
		p95Ms: r(.95),
		maxMs: n[n.length - 1]
	};
}
var wS = (() => (() => {
	let e = globalThis.performance.memory;
	return e ? {
		usedMB: e.usedJSHeapSize / 1048576,
		limitMB: e.jsHeapSizeLimit / 1048576
	} : null;
}))();
function TS(e = 500) {
	let t = r(), n = Le((e) => e.retainPerformanceSampling), { render: r$15, engine: i } = Le(useShallow((e) => e.performance)), a = Le((e) => e.framePhases), o = Le((e) => e.shadow), s = Le((e) => e.resolution), c = Le((e) => e.gpuMs), l = Le((e) => e.cpuBound), u = L$2((e) => e.profile.tier), [d, f] = useState({
		frames: SS,
		drawnFps: null,
		fixedTicksPerSecond: null,
		memory: null,
		nearOnlyCasters: 0
	});
	useEffect(() => n(), [n]), useEffect(() => {
		let n = [], r = () => t?.stats.snapshot(), i = r(), a = 0, o = globalThis.performance.now(), s = requestAnimationFrame(function t(c) {
			a && n.push(c - a), a = c;
			let l = c - o;
			if (l >= e) {
				let e = r(), t = (t) => {
					let n = (e?.[t] ?? 0) - (i?.[t] ?? 0);
					return e && n >= 0 ? n * 1e3 / l : null;
				};
				f({
					frames: CS(n, l),
					drawnFps: t("frames"),
					fixedTicksPerSecond: t("fixedTicks"),
					memory: wS(),
					nearOnlyCasters: li()
				}), i = e, n.length = 0, o = c;
			}
			s = requestAnimationFrame(t);
		});
		return () => cancelAnimationFrame(s);
	}, [e, t]);
	let { nearOnlyCasters: p, ...m } = d;
	return {
		...m,
		render: r$15,
		engine: i,
		phases: a,
		tier: u,
		shadow: o ? {
			...o,
			nearOnlyCasters: p
		} : null,
		resolution: s,
		gpuMs: c,
		cpuBound: l
	};
}
function DS({ fps: e = 30, afterMs: t = 2e3 } = {}) {
	let n = 900 / e, r = -Infinity, i = -Infinity;
	return {
		activity(e) {
			e > r && (r = e);
		},
		shouldDraw(e) {
			return e - r >= t && e - i < n ? !1 : (i = e, !0);
		}
	};
}
var bw = (() => (([e, t, n], [r, i, a], { x: o, y: s, z: c }) => Math.abs(o - e) <= r / 2 && Math.abs(s - t) <= i / 2 && Math.abs(c - n) <= a / 2))();
function xw({ center: e, size: t, profile: n, lamp: r$17, blendSeconds: i = .6 }) {
	let a = useThree((e) => e.scene), o = r(), s = useRef(null), c = useRef({
		blend: 0,
		profile: n
	}).current;
	if (c.profile = n, useEffect(() => {
		let e = Eo(a);
		return e.zones.set(c, c), () => {
			e.zones.delete(c), e.apply();
		};
	}, [a, c]), M("effects", (n) => {
		let l = o?.stateManager.getActiveState().position, u = l && bw(e, t, l) ? 1 : 0;
		if (c.blend === u && u === 0) return;
		let d = n / Math.max(i, .001);
		c.blend = u > c.blend ? Math.min(u, c.blend + d) : Math.max(u, c.blend - d), Eo(a).apply(), s.current && (s.current.intensity = (r$17?.intensity ?? 0) * c.blend);
	}, { label: "lighting:zone" }), !r$17) return null;
	let l = e[1] - t[1] / 2;
	return jsx("pointLight", {
		ref: s,
		position: [
			e[0],
			l + (r$17.height ?? 2.6),
			e[2]
		],
		color: r$17.color ?? "#ffd9a8",
		intensity: 0,
		distance: r$17.distance ?? 10,
		decay: 2
	});
}
var aD = (() => 3)();
var oD = (() => 6)();
var sD = (() => 255)();
var cD = (() => 16)();
var lD = (() => .04045)();
var uD = (() => 12.92)();
var dD = (() => .055)();
var fD = (() => 1.055)();
var pD = (() => 2.4)();
var mD = (() => [
	.5,
	.5,
	.5
])();
function hD(e) {
	return e <= lD ? e / uD : ((e + dD) / fD) ** pD;
}
function gD(e) {
	if (!e) return mD;
	let t = e.startsWith("#") ? e.slice(1) : e, n = t.length === aD ? t.split("").map((e) => e + e).join("") : t;
	if (n.length !== oD || !/^[0-9a-fA-F]+$/.test(n)) return mD;
	let r = (e) => hD(Number.parseInt(n.slice(e, e + 2), cD) / sD);
	return [
		r(0),
		r(2),
		r(4)
	];
}
export { f as AFTER_MOTION_FRAME_ORDER, Ar as BUILDING_FARM_CROP_OPTIONS, Pr as BUILDING_FARM_EDGE_OPTIONS, Nr as BUILDING_FARM_ROWS_OPTIONS, jr as BUILDING_FARM_SOIL_OPTIONS, Mr as BUILDING_FARM_STAGE_OPTIONS, hr as BUILDING_TILE_OBJECT_OPTIONS, fr as BUILDING_TILE_PRESETS, gr as BUILDING_TILE_SHAPE_OPTIONS, mr as BUILDING_TREE_COLOR_PRESETS, pr as BUILDING_TREE_OPTIONS, sr as BUILDING_WALL_KIND_OPTIONS, lr as BUILDING_WALL_PRESETS, u as CAMERA_CONTROLLER_MODE_OPTIONS, Fi as DEFAULT_BUILDING_OBJECT_CATALOG, d as FRAME_PHASES, N as FrameSchedulerHost, P as GaesupRuntimeProvider, Ie as GaesupStoreProvider, Y as GaesupWorld, Y as WorldConfigProvider, U_ as GameplayArea, o_ as InteractionTracker, xw as LightingZone, hv as ToastHost, pn as buildingCellToWorld, ub as createBuildingPlugin, Yy as createBuildingScopeId, Rr as createBuildingStore, Rt as createGaesupRuntime, DS as createIdleFrameGate, xn as createTileFootprint, Ke as createWorldInputScope, It as defaultMultiplayerConfig, gn as edgeToWallTransform, Li as getDefaultBuildingObject, gD as hexToLinearRgb, wo as readFarmPlot, q as tilePositionToCell, _y as useAmbientBgm, Br as useBuildingStore, Vr as useBuildingStoreApi, O as useCanvasFrameScheduler, P$1 as useClickNavigationRoute, i_ as useCurrentInteraction, M as useEngineFrame, r as useGaesupRuntime, Re as useGaesupStoreApi, Nv as useGameTime, is as useInputBackend, Gt as useInteractablesStoreApi, a_ as useInteractionKey, s_ as useInteractionSystem, Ie$1 as useMultiplayer, TS as usePerformanceReport, fa as useStateSystem, T as useToastStore, h as useUIConfigStore, p as useWeatherStore, Ye as useWorldInputScope };
