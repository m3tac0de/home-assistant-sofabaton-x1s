// node_modules/@lit/reactive-element/css-tag.js
var t = globalThis;
var e = t.ShadowRoot && (void 0 === t.ShadyCSS || t.ShadyCSS.nativeShadow) && "adoptedStyleSheets" in Document.prototype && "replace" in CSSStyleSheet.prototype;
var s = /* @__PURE__ */ Symbol();
var o = /* @__PURE__ */ new WeakMap();
var n = class {
  constructor(t5, e6, o8) {
    if (this._$cssResult$ = true, o8 !== s) throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");
    this.cssText = t5, this.t = e6;
  }
  get styleSheet() {
    let t5 = this.o;
    const s7 = this.t;
    if (e && void 0 === t5) {
      const e6 = void 0 !== s7 && 1 === s7.length;
      e6 && (t5 = o.get(s7)), void 0 === t5 && ((this.o = t5 = new CSSStyleSheet()).replaceSync(this.cssText), e6 && o.set(s7, t5));
    }
    return t5;
  }
  toString() {
    return this.cssText;
  }
};
var r = (t5) => new n("string" == typeof t5 ? t5 : t5 + "", void 0, s);
var i = (t5, ...e6) => {
  const o8 = 1 === t5.length ? t5[0] : e6.reduce((e7, s7, o9) => e7 + ((t6) => {
    if (true === t6._$cssResult$) return t6.cssText;
    if ("number" == typeof t6) return t6;
    throw Error("Value passed to 'css' function must be a 'css' function result: " + t6 + ". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.");
  })(s7) + t5[o9 + 1], t5[0]);
  return new n(o8, t5, s);
};
var S = (s7, o8) => {
  if (e) s7.adoptedStyleSheets = o8.map((t5) => t5 instanceof CSSStyleSheet ? t5 : t5.styleSheet);
  else for (const e6 of o8) {
    const o9 = document.createElement("style"), n7 = t.litNonce;
    void 0 !== n7 && o9.setAttribute("nonce", n7), o9.textContent = e6.cssText, s7.appendChild(o9);
  }
};
var c = e ? (t5) => t5 : (t5) => t5 instanceof CSSStyleSheet ? ((t6) => {
  let e6 = "";
  for (const s7 of t6.cssRules) e6 += s7.cssText;
  return r(e6);
})(t5) : t5;

// node_modules/@lit/reactive-element/reactive-element.js
var { is: i2, defineProperty: e2, getOwnPropertyDescriptor: h, getOwnPropertyNames: r2, getOwnPropertySymbols: o2, getPrototypeOf: n2 } = Object;
var a = globalThis;
var c2 = a.trustedTypes;
var l = c2 ? c2.emptyScript : "";
var p = a.reactiveElementPolyfillSupport;
var d = (t5, s7) => t5;
var u = { toAttribute(t5, s7) {
  switch (s7) {
    case Boolean:
      t5 = t5 ? l : null;
      break;
    case Object:
    case Array:
      t5 = null == t5 ? t5 : JSON.stringify(t5);
  }
  return t5;
}, fromAttribute(t5, s7) {
  let i7 = t5;
  switch (s7) {
    case Boolean:
      i7 = null !== t5;
      break;
    case Number:
      i7 = null === t5 ? null : Number(t5);
      break;
    case Object:
    case Array:
      try {
        i7 = JSON.parse(t5);
      } catch (t6) {
        i7 = null;
      }
  }
  return i7;
} };
var f = (t5, s7) => !i2(t5, s7);
var b = { attribute: true, type: String, converter: u, reflect: false, useDefault: false, hasChanged: f };
Symbol.metadata ?? (Symbol.metadata = /* @__PURE__ */ Symbol("metadata")), a.litPropertyMetadata ?? (a.litPropertyMetadata = /* @__PURE__ */ new WeakMap());
var y = class extends HTMLElement {
  static addInitializer(t5) {
    this._$Ei(), (this.l ?? (this.l = [])).push(t5);
  }
  static get observedAttributes() {
    return this.finalize(), this._$Eh && [...this._$Eh.keys()];
  }
  static createProperty(t5, s7 = b) {
    if (s7.state && (s7.attribute = false), this._$Ei(), this.prototype.hasOwnProperty(t5) && ((s7 = Object.create(s7)).wrapped = true), this.elementProperties.set(t5, s7), !s7.noAccessor) {
      const i7 = /* @__PURE__ */ Symbol(), h6 = this.getPropertyDescriptor(t5, i7, s7);
      void 0 !== h6 && e2(this.prototype, t5, h6);
    }
  }
  static getPropertyDescriptor(t5, s7, i7) {
    const { get: e6, set: r6 } = h(this.prototype, t5) ?? { get() {
      return this[s7];
    }, set(t6) {
      this[s7] = t6;
    } };
    return { get: e6, set(s8) {
      const h6 = e6?.call(this);
      r6?.call(this, s8), this.requestUpdate(t5, h6, i7);
    }, configurable: true, enumerable: true };
  }
  static getPropertyOptions(t5) {
    return this.elementProperties.get(t5) ?? b;
  }
  static _$Ei() {
    if (this.hasOwnProperty(d("elementProperties"))) return;
    const t5 = n2(this);
    t5.finalize(), void 0 !== t5.l && (this.l = [...t5.l]), this.elementProperties = new Map(t5.elementProperties);
  }
  static finalize() {
    if (this.hasOwnProperty(d("finalized"))) return;
    if (this.finalized = true, this._$Ei(), this.hasOwnProperty(d("properties"))) {
      const t6 = this.properties, s7 = [...r2(t6), ...o2(t6)];
      for (const i7 of s7) this.createProperty(i7, t6[i7]);
    }
    const t5 = this[Symbol.metadata];
    if (null !== t5) {
      const s7 = litPropertyMetadata.get(t5);
      if (void 0 !== s7) for (const [t6, i7] of s7) this.elementProperties.set(t6, i7);
    }
    this._$Eh = /* @__PURE__ */ new Map();
    for (const [t6, s7] of this.elementProperties) {
      const i7 = this._$Eu(t6, s7);
      void 0 !== i7 && this._$Eh.set(i7, t6);
    }
    this.elementStyles = this.finalizeStyles(this.styles);
  }
  static finalizeStyles(s7) {
    const i7 = [];
    if (Array.isArray(s7)) {
      const e6 = new Set(s7.flat(1 / 0).reverse());
      for (const s8 of e6) i7.unshift(c(s8));
    } else void 0 !== s7 && i7.push(c(s7));
    return i7;
  }
  static _$Eu(t5, s7) {
    const i7 = s7.attribute;
    return false === i7 ? void 0 : "string" == typeof i7 ? i7 : "string" == typeof t5 ? t5.toLowerCase() : void 0;
  }
  constructor() {
    super(), this._$Ep = void 0, this.isUpdatePending = false, this.hasUpdated = false, this._$Em = null, this._$Ev();
  }
  _$Ev() {
    this._$ES = new Promise((t5) => this.enableUpdating = t5), this._$AL = /* @__PURE__ */ new Map(), this._$E_(), this.requestUpdate(), this.constructor.l?.forEach((t5) => t5(this));
  }
  addController(t5) {
    (this._$EO ?? (this._$EO = /* @__PURE__ */ new Set())).add(t5), void 0 !== this.renderRoot && this.isConnected && t5.hostConnected?.();
  }
  removeController(t5) {
    this._$EO?.delete(t5);
  }
  _$E_() {
    const t5 = /* @__PURE__ */ new Map(), s7 = this.constructor.elementProperties;
    for (const i7 of s7.keys()) this.hasOwnProperty(i7) && (t5.set(i7, this[i7]), delete this[i7]);
    t5.size > 0 && (this._$Ep = t5);
  }
  createRenderRoot() {
    const t5 = this.shadowRoot ?? this.attachShadow(this.constructor.shadowRootOptions);
    return S(t5, this.constructor.elementStyles), t5;
  }
  connectedCallback() {
    this.renderRoot ?? (this.renderRoot = this.createRenderRoot()), this.enableUpdating(true), this._$EO?.forEach((t5) => t5.hostConnected?.());
  }
  enableUpdating(t5) {
  }
  disconnectedCallback() {
    this._$EO?.forEach((t5) => t5.hostDisconnected?.());
  }
  attributeChangedCallback(t5, s7, i7) {
    this._$AK(t5, i7);
  }
  _$ET(t5, s7) {
    const i7 = this.constructor.elementProperties.get(t5), e6 = this.constructor._$Eu(t5, i7);
    if (void 0 !== e6 && true === i7.reflect) {
      const h6 = (void 0 !== i7.converter?.toAttribute ? i7.converter : u).toAttribute(s7, i7.type);
      this._$Em = t5, null == h6 ? this.removeAttribute(e6) : this.setAttribute(e6, h6), this._$Em = null;
    }
  }
  _$AK(t5, s7) {
    const i7 = this.constructor, e6 = i7._$Eh.get(t5);
    if (void 0 !== e6 && this._$Em !== e6) {
      const t6 = i7.getPropertyOptions(e6), h6 = "function" == typeof t6.converter ? { fromAttribute: t6.converter } : void 0 !== t6.converter?.fromAttribute ? t6.converter : u;
      this._$Em = e6;
      const r6 = h6.fromAttribute(s7, t6.type);
      this[e6] = r6 ?? this._$Ej?.get(e6) ?? r6, this._$Em = null;
    }
  }
  requestUpdate(t5, s7, i7, e6 = false, h6) {
    if (void 0 !== t5) {
      const r6 = this.constructor;
      if (false === e6 && (h6 = this[t5]), i7 ?? (i7 = r6.getPropertyOptions(t5)), !((i7.hasChanged ?? f)(h6, s7) || i7.useDefault && i7.reflect && h6 === this._$Ej?.get(t5) && !this.hasAttribute(r6._$Eu(t5, i7)))) return;
      this.C(t5, s7, i7);
    }
    false === this.isUpdatePending && (this._$ES = this._$EP());
  }
  C(t5, s7, { useDefault: i7, reflect: e6, wrapped: h6 }, r6) {
    i7 && !(this._$Ej ?? (this._$Ej = /* @__PURE__ */ new Map())).has(t5) && (this._$Ej.set(t5, r6 ?? s7 ?? this[t5]), true !== h6 || void 0 !== r6) || (this._$AL.has(t5) || (this.hasUpdated || i7 || (s7 = void 0), this._$AL.set(t5, s7)), true === e6 && this._$Em !== t5 && (this._$Eq ?? (this._$Eq = /* @__PURE__ */ new Set())).add(t5));
  }
  async _$EP() {
    this.isUpdatePending = true;
    try {
      await this._$ES;
    } catch (t6) {
      Promise.reject(t6);
    }
    const t5 = this.scheduleUpdate();
    return null != t5 && await t5, !this.isUpdatePending;
  }
  scheduleUpdate() {
    return this.performUpdate();
  }
  performUpdate() {
    if (!this.isUpdatePending) return;
    if (!this.hasUpdated) {
      if (this.renderRoot ?? (this.renderRoot = this.createRenderRoot()), this._$Ep) {
        for (const [t7, s8] of this._$Ep) this[t7] = s8;
        this._$Ep = void 0;
      }
      const t6 = this.constructor.elementProperties;
      if (t6.size > 0) for (const [s8, i7] of t6) {
        const { wrapped: t7 } = i7, e6 = this[s8];
        true !== t7 || this._$AL.has(s8) || void 0 === e6 || this.C(s8, void 0, i7, e6);
      }
    }
    let t5 = false;
    const s7 = this._$AL;
    try {
      t5 = this.shouldUpdate(s7), t5 ? (this.willUpdate(s7), this._$EO?.forEach((t6) => t6.hostUpdate?.()), this.update(s7)) : this._$EM();
    } catch (s8) {
      throw t5 = false, this._$EM(), s8;
    }
    t5 && this._$AE(s7);
  }
  willUpdate(t5) {
  }
  _$AE(t5) {
    this._$EO?.forEach((t6) => t6.hostUpdated?.()), this.hasUpdated || (this.hasUpdated = true, this.firstUpdated(t5)), this.updated(t5);
  }
  _$EM() {
    this._$AL = /* @__PURE__ */ new Map(), this.isUpdatePending = false;
  }
  get updateComplete() {
    return this.getUpdateComplete();
  }
  getUpdateComplete() {
    return this._$ES;
  }
  shouldUpdate(t5) {
    return true;
  }
  update(t5) {
    this._$Eq && (this._$Eq = this._$Eq.forEach((t6) => this._$ET(t6, this[t6]))), this._$EM();
  }
  updated(t5) {
  }
  firstUpdated(t5) {
  }
};
y.elementStyles = [], y.shadowRootOptions = { mode: "open" }, y[d("elementProperties")] = /* @__PURE__ */ new Map(), y[d("finalized")] = /* @__PURE__ */ new Map(), p?.({ ReactiveElement: y }), (a.reactiveElementVersions ?? (a.reactiveElementVersions = [])).push("2.1.2");

// node_modules/lit-html/lit-html.js
var t2 = globalThis;
var i3 = (t5) => t5;
var s2 = t2.trustedTypes;
var e3 = s2 ? s2.createPolicy("lit-html", { createHTML: (t5) => t5 }) : void 0;
var h2 = "$lit$";
var o3 = `lit$${Math.random().toFixed(9).slice(2)}$`;
var n3 = "?" + o3;
var r3 = `<${n3}>`;
var l2 = document;
var c3 = () => l2.createComment("");
var a2 = (t5) => null === t5 || "object" != typeof t5 && "function" != typeof t5;
var u2 = Array.isArray;
var d2 = (t5) => u2(t5) || "function" == typeof t5?.[Symbol.iterator];
var f2 = "[ 	\n\f\r]";
var v = /<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g;
var _ = /-->/g;
var m = />/g;
var p2 = RegExp(`>|${f2}(?:([^\\s"'>=/]+)(${f2}*=${f2}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`, "g");
var g = /'/g;
var $ = /"/g;
var y2 = /^(?:script|style|textarea|title)$/i;
var x = (t5) => (i7, ...s7) => ({ _$litType$: t5, strings: i7, values: s7 });
var b2 = x(1);
var w = x(2);
var T = x(3);
var E = /* @__PURE__ */ Symbol.for("lit-noChange");
var A = /* @__PURE__ */ Symbol.for("lit-nothing");
var C = /* @__PURE__ */ new WeakMap();
var P = l2.createTreeWalker(l2, 129);
function V(t5, i7) {
  if (!u2(t5) || !t5.hasOwnProperty("raw")) throw Error("invalid template strings array");
  return void 0 !== e3 ? e3.createHTML(i7) : i7;
}
var N = (t5, i7) => {
  const s7 = t5.length - 1, e6 = [];
  let n7, l4 = 2 === i7 ? "<svg>" : 3 === i7 ? "<math>" : "", c7 = v;
  for (let i8 = 0; i8 < s7; i8++) {
    const s8 = t5[i8];
    let a4, u6, d3 = -1, f4 = 0;
    for (; f4 < s8.length && (c7.lastIndex = f4, u6 = c7.exec(s8), null !== u6); ) f4 = c7.lastIndex, c7 === v ? "!--" === u6[1] ? c7 = _ : void 0 !== u6[1] ? c7 = m : void 0 !== u6[2] ? (y2.test(u6[2]) && (n7 = RegExp("</" + u6[2], "g")), c7 = p2) : void 0 !== u6[3] && (c7 = p2) : c7 === p2 ? ">" === u6[0] ? (c7 = n7 ?? v, d3 = -1) : void 0 === u6[1] ? d3 = -2 : (d3 = c7.lastIndex - u6[2].length, a4 = u6[1], c7 = void 0 === u6[3] ? p2 : '"' === u6[3] ? $ : g) : c7 === $ || c7 === g ? c7 = p2 : c7 === _ || c7 === m ? c7 = v : (c7 = p2, n7 = void 0);
    const x2 = c7 === p2 && t5[i8 + 1].startsWith("/>") ? " " : "";
    l4 += c7 === v ? s8 + r3 : d3 >= 0 ? (e6.push(a4), s8.slice(0, d3) + h2 + s8.slice(d3) + o3 + x2) : s8 + o3 + (-2 === d3 ? i8 : x2);
  }
  return [V(t5, l4 + (t5[s7] || "<?>") + (2 === i7 ? "</svg>" : 3 === i7 ? "</math>" : "")), e6];
};
var S2 = class _S {
  constructor({ strings: t5, _$litType$: i7 }, e6) {
    let r6;
    this.parts = [];
    let l4 = 0, a4 = 0;
    const u6 = t5.length - 1, d3 = this.parts, [f4, v3] = N(t5, i7);
    if (this.el = _S.createElement(f4, e6), P.currentNode = this.el.content, 2 === i7 || 3 === i7) {
      const t6 = this.el.content.firstChild;
      t6.replaceWith(...t6.childNodes);
    }
    for (; null !== (r6 = P.nextNode()) && d3.length < u6; ) {
      if (1 === r6.nodeType) {
        if (r6.hasAttributes()) for (const t6 of r6.getAttributeNames()) if (t6.endsWith(h2)) {
          const i8 = v3[a4++], s7 = r6.getAttribute(t6).split(o3), e7 = /([.?@])?(.*)/.exec(i8);
          d3.push({ type: 1, index: l4, name: e7[2], strings: s7, ctor: "." === e7[1] ? I : "?" === e7[1] ? L : "@" === e7[1] ? z : H }), r6.removeAttribute(t6);
        } else t6.startsWith(o3) && (d3.push({ type: 6, index: l4 }), r6.removeAttribute(t6));
        if (y2.test(r6.tagName)) {
          const t6 = r6.textContent.split(o3), i8 = t6.length - 1;
          if (i8 > 0) {
            r6.textContent = s2 ? s2.emptyScript : "";
            for (let s7 = 0; s7 < i8; s7++) r6.append(t6[s7], c3()), P.nextNode(), d3.push({ type: 2, index: ++l4 });
            r6.append(t6[i8], c3());
          }
        }
      } else if (8 === r6.nodeType) if (r6.data === n3) d3.push({ type: 2, index: l4 });
      else {
        let t6 = -1;
        for (; -1 !== (t6 = r6.data.indexOf(o3, t6 + 1)); ) d3.push({ type: 7, index: l4 }), t6 += o3.length - 1;
      }
      l4++;
    }
  }
  static createElement(t5, i7) {
    const s7 = l2.createElement("template");
    return s7.innerHTML = t5, s7;
  }
};
function M(t5, i7, s7 = t5, e6) {
  if (i7 === E) return i7;
  let h6 = void 0 !== e6 ? s7._$Co?.[e6] : s7._$Cl;
  const o8 = a2(i7) ? void 0 : i7._$litDirective$;
  return h6?.constructor !== o8 && (h6?._$AO?.(false), void 0 === o8 ? h6 = void 0 : (h6 = new o8(t5), h6._$AT(t5, s7, e6)), void 0 !== e6 ? (s7._$Co ?? (s7._$Co = []))[e6] = h6 : s7._$Cl = h6), void 0 !== h6 && (i7 = M(t5, h6._$AS(t5, i7.values), h6, e6)), i7;
}
var R = class {
  constructor(t5, i7) {
    this._$AV = [], this._$AN = void 0, this._$AD = t5, this._$AM = i7;
  }
  get parentNode() {
    return this._$AM.parentNode;
  }
  get _$AU() {
    return this._$AM._$AU;
  }
  u(t5) {
    const { el: { content: i7 }, parts: s7 } = this._$AD, e6 = (t5?.creationScope ?? l2).importNode(i7, true);
    P.currentNode = e6;
    let h6 = P.nextNode(), o8 = 0, n7 = 0, r6 = s7[0];
    for (; void 0 !== r6; ) {
      if (o8 === r6.index) {
        let i8;
        2 === r6.type ? i8 = new k(h6, h6.nextSibling, this, t5) : 1 === r6.type ? i8 = new r6.ctor(h6, r6.name, r6.strings, this, t5) : 6 === r6.type && (i8 = new Z(h6, this, t5)), this._$AV.push(i8), r6 = s7[++n7];
      }
      o8 !== r6?.index && (h6 = P.nextNode(), o8++);
    }
    return P.currentNode = l2, e6;
  }
  p(t5) {
    let i7 = 0;
    for (const s7 of this._$AV) void 0 !== s7 && (void 0 !== s7.strings ? (s7._$AI(t5, s7, i7), i7 += s7.strings.length - 2) : s7._$AI(t5[i7])), i7++;
  }
};
var k = class _k {
  get _$AU() {
    return this._$AM?._$AU ?? this._$Cv;
  }
  constructor(t5, i7, s7, e6) {
    this.type = 2, this._$AH = A, this._$AN = void 0, this._$AA = t5, this._$AB = i7, this._$AM = s7, this.options = e6, this._$Cv = e6?.isConnected ?? true;
  }
  get parentNode() {
    let t5 = this._$AA.parentNode;
    const i7 = this._$AM;
    return void 0 !== i7 && 11 === t5?.nodeType && (t5 = i7.parentNode), t5;
  }
  get startNode() {
    return this._$AA;
  }
  get endNode() {
    return this._$AB;
  }
  _$AI(t5, i7 = this) {
    t5 = M(this, t5, i7), a2(t5) ? t5 === A || null == t5 || "" === t5 ? (this._$AH !== A && this._$AR(), this._$AH = A) : t5 !== this._$AH && t5 !== E && this._(t5) : void 0 !== t5._$litType$ ? this.$(t5) : void 0 !== t5.nodeType ? this.T(t5) : d2(t5) ? this.k(t5) : this._(t5);
  }
  O(t5) {
    return this._$AA.parentNode.insertBefore(t5, this._$AB);
  }
  T(t5) {
    this._$AH !== t5 && (this._$AR(), this._$AH = this.O(t5));
  }
  _(t5) {
    this._$AH !== A && a2(this._$AH) ? this._$AA.nextSibling.data = t5 : this.T(l2.createTextNode(t5)), this._$AH = t5;
  }
  $(t5) {
    const { values: i7, _$litType$: s7 } = t5, e6 = "number" == typeof s7 ? this._$AC(t5) : (void 0 === s7.el && (s7.el = S2.createElement(V(s7.h, s7.h[0]), this.options)), s7);
    if (this._$AH?._$AD === e6) this._$AH.p(i7);
    else {
      const t6 = new R(e6, this), s8 = t6.u(this.options);
      t6.p(i7), this.T(s8), this._$AH = t6;
    }
  }
  _$AC(t5) {
    let i7 = C.get(t5.strings);
    return void 0 === i7 && C.set(t5.strings, i7 = new S2(t5)), i7;
  }
  k(t5) {
    u2(this._$AH) || (this._$AH = [], this._$AR());
    const i7 = this._$AH;
    let s7, e6 = 0;
    for (const h6 of t5) e6 === i7.length ? i7.push(s7 = new _k(this.O(c3()), this.O(c3()), this, this.options)) : s7 = i7[e6], s7._$AI(h6), e6++;
    e6 < i7.length && (this._$AR(s7 && s7._$AB.nextSibling, e6), i7.length = e6);
  }
  _$AR(t5 = this._$AA.nextSibling, s7) {
    for (this._$AP?.(false, true, s7); t5 !== this._$AB; ) {
      const s8 = i3(t5).nextSibling;
      i3(t5).remove(), t5 = s8;
    }
  }
  setConnected(t5) {
    void 0 === this._$AM && (this._$Cv = t5, this._$AP?.(t5));
  }
};
var H = class {
  get tagName() {
    return this.element.tagName;
  }
  get _$AU() {
    return this._$AM._$AU;
  }
  constructor(t5, i7, s7, e6, h6) {
    this.type = 1, this._$AH = A, this._$AN = void 0, this.element = t5, this.name = i7, this._$AM = e6, this.options = h6, s7.length > 2 || "" !== s7[0] || "" !== s7[1] ? (this._$AH = Array(s7.length - 1).fill(new String()), this.strings = s7) : this._$AH = A;
  }
  _$AI(t5, i7 = this, s7, e6) {
    const h6 = this.strings;
    let o8 = false;
    if (void 0 === h6) t5 = M(this, t5, i7, 0), o8 = !a2(t5) || t5 !== this._$AH && t5 !== E, o8 && (this._$AH = t5);
    else {
      const e7 = t5;
      let n7, r6;
      for (t5 = h6[0], n7 = 0; n7 < h6.length - 1; n7++) r6 = M(this, e7[s7 + n7], i7, n7), r6 === E && (r6 = this._$AH[n7]), o8 || (o8 = !a2(r6) || r6 !== this._$AH[n7]), r6 === A ? t5 = A : t5 !== A && (t5 += (r6 ?? "") + h6[n7 + 1]), this._$AH[n7] = r6;
    }
    o8 && !e6 && this.j(t5);
  }
  j(t5) {
    t5 === A ? this.element.removeAttribute(this.name) : this.element.setAttribute(this.name, t5 ?? "");
  }
};
var I = class extends H {
  constructor() {
    super(...arguments), this.type = 3;
  }
  j(t5) {
    this.element[this.name] = t5 === A ? void 0 : t5;
  }
};
var L = class extends H {
  constructor() {
    super(...arguments), this.type = 4;
  }
  j(t5) {
    this.element.toggleAttribute(this.name, !!t5 && t5 !== A);
  }
};
var z = class extends H {
  constructor(t5, i7, s7, e6, h6) {
    super(t5, i7, s7, e6, h6), this.type = 5;
  }
  _$AI(t5, i7 = this) {
    if ((t5 = M(this, t5, i7, 0) ?? A) === E) return;
    const s7 = this._$AH, e6 = t5 === A && s7 !== A || t5.capture !== s7.capture || t5.once !== s7.once || t5.passive !== s7.passive, h6 = t5 !== A && (s7 === A || e6);
    e6 && this.element.removeEventListener(this.name, this, s7), h6 && this.element.addEventListener(this.name, this, t5), this._$AH = t5;
  }
  handleEvent(t5) {
    "function" == typeof this._$AH ? this._$AH.call(this.options?.host ?? this.element, t5) : this._$AH.handleEvent(t5);
  }
};
var Z = class {
  constructor(t5, i7, s7) {
    this.element = t5, this.type = 6, this._$AN = void 0, this._$AM = i7, this.options = s7;
  }
  get _$AU() {
    return this._$AM._$AU;
  }
  _$AI(t5) {
    M(this, t5);
  }
};
var j = { M: h2, P: o3, A: n3, C: 1, L: N, R, D: d2, V: M, I: k, H, N: L, U: z, B: I, F: Z };
var B = t2.litHtmlPolyfillSupport;
B?.(S2, k), (t2.litHtmlVersions ?? (t2.litHtmlVersions = [])).push("3.3.2");
var D = (t5, i7, s7) => {
  const e6 = s7?.renderBefore ?? i7;
  let h6 = e6._$litPart$;
  if (void 0 === h6) {
    const t6 = s7?.renderBefore ?? null;
    e6._$litPart$ = h6 = new k(i7.insertBefore(c3(), t6), t6, void 0, s7 ?? {});
  }
  return h6._$AI(t5), h6;
};

// node_modules/lit-element/lit-element.js
var s3 = globalThis;
var i4 = class extends y {
  constructor() {
    super(...arguments), this.renderOptions = { host: this }, this._$Do = void 0;
  }
  createRenderRoot() {
    var _a;
    const t5 = super.createRenderRoot();
    return (_a = this.renderOptions).renderBefore ?? (_a.renderBefore = t5.firstChild), t5;
  }
  update(t5) {
    const r6 = this.render();
    this.hasUpdated || (this.renderOptions.isConnected = this.isConnected), super.update(t5), this._$Do = D(r6, this.renderRoot, this.renderOptions);
  }
  connectedCallback() {
    super.connectedCallback(), this._$Do?.setConnected(true);
  }
  disconnectedCallback() {
    super.disconnectedCallback(), this._$Do?.setConnected(false);
  }
  render() {
    return E;
  }
};
i4._$litElement$ = true, i4["finalized"] = true, s3.litElementHydrateSupport?.({ LitElement: i4 });
var o4 = s3.litElementPolyfillSupport;
o4?.({ LitElement: i4 });
(s3.litElementVersions ?? (s3.litElementVersions = [])).push("4.2.2");

// remote-card/src/remote-card-layout.ts
var DEFAULT_GROUP_ORDER = [
  "activity",
  "macro_favorites",
  "macros_row",
  "favorites_row",
  "dpad",
  "nav",
  "mid",
  "media",
  "colors",
  "abc",
  // Device-mode-only Shortcuts row. Listed last so normalizedGroupOrder
  // back-fills every stored group_order with it in last position; the
  // activity side admits the key but never renders or lists the group.
  "shortcuts"
];
var DEFAULT_GROUP_ORDER_SET = new Set(DEFAULT_GROUP_ORDER);
var DEFAULT_ROW_VISIBLE_ROWS = 2;
var MIN_ROW_VISIBLE_ROWS = 1;
var MAX_ROW_VISIBLE_ROWS = 6;
var LAYOUT_KEYS = [
  "group_order",
  "show_activity",
  "show_dpad",
  "show_nav",
  "show_mid",
  "show_volume",
  "show_channel",
  "show_media",
  "show_dvr",
  "show_colors",
  "show_abc",
  "show_numpad",
  "show_touchpad",
  "show_macros_button",
  "show_favorites_button",
  "show_device_toggle",
  "mf_as_rows",
  "mf_row_visible_rows",
  "show_favorite_device_names"
];
var DEVICE_LAYOUT_PREFIX = "device:";
var DEVICE_DEFAULT_LAYOUT_KEY = "device:default";
function deviceLayoutKey(deviceId) {
  return `${DEVICE_LAYOUT_PREFIX}${deviceId == null ? "default" : String(deviceId)}`;
}
function isDeviceLayoutKey(selection) {
  return typeof selection === "string" && selection.startsWith(DEVICE_LAYOUT_PREFIX);
}
function parseDeviceLayoutKey(selection) {
  if (!isDeviceLayoutKey(selection)) return null;
  const rest = String(selection).slice(DEVICE_LAYOUT_PREFIX.length);
  const id = Number(rest);
  return Number.isFinite(id) ? id : null;
}
var DEVICE_LAYOUT_KEYS = [
  "group_order",
  "show_activity",
  "show_dpad",
  "show_nav",
  "show_volume",
  "show_channel",
  "show_media",
  "show_dvr",
  "show_colors",
  "show_abc",
  "show_numpad",
  "show_touchpad",
  "show_commands_button",
  "show_power_button",
  "show_device_toggle",
  "show_shortcuts",
  "c_as_rows",
  "c_row_visible_rows"
];
var DEVICE_STORED_KEY_FOR = {
  mf_as_rows: "c_as_rows",
  mf_row_visible_rows: "c_row_visible_rows"
};
var DEVICE_INTERNAL_KEY_FOR = Object.fromEntries(
  Object.entries(DEVICE_STORED_KEY_FOR).map(([internal, stored]) => [stored, internal])
);
var DEVICE_LAYOUT_KEY_SET = new Set(DEVICE_LAYOUT_KEYS);
function deviceModeBlock(config) {
  const block = config?.device_mode;
  return block && typeof block === "object" ? block : null;
}
function keyStyleFromConfig(config) {
  const value = config?.key_style;
  return value === "tinted" || value === "elevated" || value === "glossy" ? value : "flat";
}
function tintedPanelsFromConfig(config) {
  return config?.tinted_panels === true || config?.key_style === "panel";
}
function deviceModeEnabledInConfig(config) {
  return deviceModeBlock(config)?.enabled !== false;
}
function openDeviceFromConfig(config) {
  const value = deviceModeBlock(config)?.open_device;
  if (value == null) return null;
  const id = Number(value);
  return Number.isFinite(id) ? id : null;
}
function storedDeviceLayer(config, layerKey) {
  const layouts = deviceModeBlock(config)?.layouts;
  const layer = layouts && typeof layouts === "object" ? layouts[layerKey] : null;
  return layer && typeof layer === "object" ? layer : null;
}
function resolveStoredDeviceLayer(layer) {
  const resolved = {};
  if (!layer || typeof layer !== "object") return resolved;
  for (const [key, value] of Object.entries(layer)) {
    if (!DEVICE_LAYOUT_KEY_SET.has(key)) continue;
    resolved[DEVICE_INTERNAL_KEY_FOR[key] ?? key] = value;
  }
  return resolved;
}
function toStoredDeviceLayer(layer) {
  const stored = {};
  for (const [key, value] of Object.entries(layer)) {
    stored[DEVICE_STORED_KEY_FOR[key] ?? key] = value;
  }
  return stored;
}
var DEVICE_LAYOUT_DEFAULTS = Object.freeze({
  show_activity: true,
  show_dpad: true,
  show_nav: true,
  show_mid: true,
  show_volume: true,
  show_channel: true,
  show_media: true,
  show_dvr: true,
  show_colors: true,
  show_abc: true,
  show_numpad: true,
  show_touchpad: true,
  show_commands_button: true,
  show_power_button: true,
  show_device_toggle: true,
  show_shortcuts: true,
  mf_as_rows: false,
  mf_row_visible_rows: DEFAULT_ROW_VISIBLE_ROWS,
  group_order: Object.freeze(DEFAULT_GROUP_ORDER.slice())
});
function layoutConfigForDevice(config, deviceId) {
  let merged = {
    ...DEVICE_LAYOUT_DEFAULTS,
    ...resolveStoredDeviceLayer(storedDeviceLayer(config, "default"))
  };
  if (deviceId != null) {
    merged = {
      ...merged,
      ...resolveStoredDeviceLayer(storedDeviceLayer(config, String(deviceId)))
    };
  }
  return merged;
}
function commandsButtonEnabled(layout) {
  if (typeof layout?.show_commands_button === "boolean") {
    return layout.show_commands_button;
  }
  return true;
}
function powerButtonEnabled(layout) {
  if (typeof layout?.show_power_button === "boolean") {
    return layout.show_power_button;
  }
  return true;
}
function deviceToggleEnabled(layout) {
  if (typeof layout?.show_device_toggle === "boolean") {
    return layout.show_device_toggle;
  }
  return true;
}
function shortcutsRowEnabled(layout) {
  if (typeof layout?.show_shortcuts === "boolean") {
    return layout.show_shortcuts;
  }
  return true;
}
var SHORTCUT_SLOTS = ["left", "middle", "right"];
function normalizedShortcutSlot(value) {
  if (!value || typeof value !== "object") return null;
  const icon = String(value.icon ?? "").trim();
  const commandId = Number(value.command_id);
  if (!icon || !Number.isFinite(commandId)) return null;
  return { icon, command_id: commandId };
}
function deviceShortcutsFromConfig(config, deviceId) {
  const result = {};
  if (deviceId == null) return result;
  const shortcuts = deviceModeBlock(config)?.shortcuts;
  const entry = shortcuts && typeof shortcuts === "object" ? shortcuts[String(deviceId)] : null;
  if (!entry || typeof entry !== "object") return result;
  for (const slot of SHORTCUT_SLOTS) {
    const normalized = normalizedShortcutSlot(entry[slot]);
    if (normalized) result[slot] = normalized;
  }
  return result;
}
function layoutBaseConfig(config) {
  const base = {};
  if (!config || typeof config !== "object") return base;
  for (const key of LAYOUT_KEYS) {
    if (config[key] !== void 0) {
      base[key] = config[key];
    }
  }
  return base;
}
function layoutDefaultConfig(config) {
  const base = layoutBaseConfig(config);
  const defaultLayout = config?.layouts?.default;
  if (defaultLayout && typeof defaultLayout === "object") {
    return { ...base, ...defaultLayout };
  }
  return base;
}
function layoutConfigForActivity(config, activityId) {
  const base = layoutDefaultConfig(config);
  const layouts = config?.layouts;
  if (!layouts || typeof layouts !== "object" || activityId == null) {
    return base;
  }
  const key = String(activityId);
  const override = layouts[key] ?? (Number.isFinite(Number(activityId)) ? layouts[Number(activityId)] : null);
  if (override && typeof override === "object") {
    return { ...base, ...override };
  }
  return base;
}
function macrosButtonEnabled(layout) {
  if (typeof layout?.show_macros_button === "boolean") {
    return layout.show_macros_button;
  }
  return true;
}
function favoritesButtonEnabled(layout) {
  if (typeof layout?.show_favorites_button === "boolean") {
    return layout.show_favorites_button;
  }
  return true;
}
function favoriteDeviceNamesEnabled(layout) {
  return layout?.show_favorite_device_names === true;
}
function mfAsRows(layout) {
  return layout?.mf_as_rows === true;
}
function clampVisibleRows(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_ROW_VISIBLE_ROWS;
  const rounded = Math.round(num);
  if (rounded < MIN_ROW_VISIBLE_ROWS) return MIN_ROW_VISIBLE_ROWS;
  if (rounded > MAX_ROW_VISIBLE_ROWS) return MAX_ROW_VISIBLE_ROWS;
  return rounded;
}
function mfRowVisibleRows(layout) {
  return clampVisibleRows(layout?.mf_row_visible_rows);
}
function volumeGroupEnabled(layout) {
  if (typeof layout?.show_volume === "boolean") return layout.show_volume;
  if (typeof layout?.show_mid === "boolean") return layout.show_mid;
  return true;
}
function channelGroupEnabled(layout) {
  if (typeof layout?.show_channel === "boolean") return layout.show_channel;
  if (typeof layout?.show_mid === "boolean") return layout.show_mid;
  return true;
}
function mediaGroupEnabled(layout) {
  if (typeof layout?.show_media === "boolean") return layout.show_media;
  return true;
}
function dvrGroupEnabled(layout) {
  if (typeof layout?.show_dvr === "boolean") return layout.show_dvr;
  return true;
}
function normalizedGroupOrder(configured) {
  const source = Array.isArray(configured) ? configured : DEFAULT_GROUP_ORDER;
  const order = [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of source) {
    const key = String(entry ?? "").trim();
    if (!DEFAULT_GROUP_ORDER_SET.has(key) || seen.has(key)) continue;
    order.push(key);
    seen.add(key);
  }
  for (const key of DEFAULT_GROUP_ORDER) {
    if (!seen.has(key)) order.push(key);
  }
  return order;
}
var GROUP_VISIBILITY_KEYS = {
  activity: "show_activity",
  dpad: "show_dpad",
  nav: "show_nav",
  mid: "show_mid",
  media: "show_media",
  colors: "show_colors",
  abc: "show_abc",
  // Device layouts only: the editor never lists the group for activity
  // selections, so the key is never written on the activity side.
  shortcuts: "show_shortcuts"
};
var ID = {
  UP: 174,
  DOWN: 178,
  LEFT: 175,
  RIGHT: 177,
  OK: 176,
  BACK: 179,
  HOME: 180,
  MENU: 181,
  VOL_UP: 182,
  VOL_DOWN: 185,
  MUTE: 184,
  CH_UP: 183,
  CH_DOWN: 186,
  GUIDE: 157,
  DVR: 155,
  PLAY: 156,
  EXIT: 154,
  A: 153,
  B: 152,
  C: 151,
  REW: 187,
  PAUSE: 188,
  FWD: 189,
  RED: 190,
  GREEN: 191,
  YELLOW: 192,
  BLUE: 193,
  // X2-only on-screen numeric keypad (docs/internal/numpad-plan.md). The
  // hub numbers them E-first (158) down to 1 (169); the card lays them out
  // in phone order.
  NUM_ENTER: 158,
  NUM_0: 159,
  NUM_DASH: 160,
  NUM_9: 161,
  NUM_8: 162,
  NUM_7: 163,
  NUM_6: 164,
  NUM_5: 165,
  NUM_4: 166,
  NUM_3: 167,
  NUM_2: 168,
  NUM_1: 169
};
var NUMPAD_KEY_IDS = Object.freeze([
  ID.NUM_1,
  ID.NUM_2,
  ID.NUM_3,
  ID.NUM_4,
  ID.NUM_5,
  ID.NUM_6,
  ID.NUM_7,
  ID.NUM_8,
  ID.NUM_9,
  ID.NUM_0,
  ID.NUM_DASH,
  ID.NUM_ENTER
]);
function numpadEnabled(layout) {
  if (typeof layout?.show_numpad === "boolean") {
    return layout.show_numpad;
  }
  return true;
}
function touchpadEnabled(layout) {
  if (typeof layout?.show_touchpad === "boolean") {
    return layout.show_touchpad;
  }
  return true;
}
var POWERED_OFF_LABELS = /* @__PURE__ */ new Set(["powered off", "powered_off", "off"]);

// remote-card/src/remote-card-strings.ts
var REMOTE_CARD_STRINGS_EN = {
  card: {
    selectEntityError: "Select a Sofabaton remote entity",
    remoteUnavailable: "Remote is unavailable (possibly because the Sofabaton app is connected).",
    noActivitiesWarning: "No activities found in remote attributes.",
    noMacros: "No macros available",
    noFavorites: "No favorites available",
    noCommands: "No commands available",
    macrosTab: "Macros",
    favoritesTab: "Favorites",
    commandsTab: "Commands",
    powerButton: "Toggle power",
    activitySelectLabel: "Activity",
    deviceSelectLabel: "Device",
    selectDevice: "Select device",
    allDevicesLayout: "Default device layout",
    filterCommands: "Filter commands",
    switchToDeviceMode: "Switch to device mode",
    switchToActivityMode: "Switch to activity mode",
    deviceKeymapMissing: "This device's commands are not cached yet. Refresh this device in the Hub tab of the Sofabaton Control Panel, then reload the dashboard.",
    deviceKeymapMissingServer: "This device is not in the hub's catalog. Refresh the hub in the Sofabaton control panel, then reload this page.",
    deviceKeymapError: "Could not load this device's commands.",
    serverReadFailed: "Could not load hub data from the server. Check the connection and try again.",
    controlRefused: "The command could not be completed. Try again.",
    poweredOff: "Powered Off",
    defaultLayout: "Default activity layout",
    activityFallback: (id) => `Activity ${id}`,
    deviceFallback: (id) => `Device ${id}`,
    pickerName: "Sofabaton Virtual Remote",
    pickerDescription: "A configurable remote for the Sofabaton X1, X1S and X2 integration."
  },
  // The sidebar remote (docs/internal/sidebar-remote-plan.md): the panel
  // chrome and the sheet titles. Key names reuse `keys`, drawer names and
  // the powered-off label reuse `card`.
  sidebar: {
    title: "Virtual Remote",
    controlPanel: "Control Panel",
    hubMenu: "Choose a hub",
    back: "Back",
    hubReachable: "Reachable",
    linkMissing: (name) => `The linked hub couldn\u2019t be found. Showing ${name}.`,
    hubUnreachable: "Unreachable",
    noHubs: "No Sofabaton hub is set up yet.",
    hubUnavailable: "Hub unavailable",
    remoteUnavailable: "The remote for this hub is unavailable.",
    controlPanelLoadFailed: "Could not load the Control Panel. Reload the page to try again.",
    activities: "Activities",
    devices: "Devices",
    allOff: "All off",
    off: "Off",
    modeToggle: "Switch between activities and devices",
    numberPad: "Number pad",
    touchpad: "Touchpad",
    touchpadKeyboard: "Use the arrow keys to move and Enter for OK",
    touchpadHelp: "Touchpad: swipe to move, tap for OK",
    options: "Remote options",
    navigation: "Navigation",
    directionPad: "Direction pad",
    showOnRemote: "Show on the remote",
    abcButtons: "A, B and C buttons",
    dvrExitButtons: "DVR and EXIT buttons",
    colorButtons: "Color buttons",
    pullHandle: "Open favorites and macros",
    pullHandleCommands: "Open commands",
    close: "Close",
    pinToDock: (name) => `Pin ${name} to the dock`,
    pinnedToDock: (name) => `${name}, pinned to the dock`,
    dockShortcut: "Dock shortcut",
    dockSwap: "Swap sides",
    dockOnLeft: "On the left",
    dockOnRight: "On the right",
    unpin: "Unpin",
    dockFull: "The dock is full",
    dockIcon: "Icon",
    starting: "Starting",
    poweringOff: "Powering off",
    working: "Working",
    appConnected: "The Sofabaton app is connected",
    operations: {
      backup_restore: "Restoring backup",
      cache_refresh: "Refreshing hub cache",
      entity_sync: "Syncing with hub",
      backup_export: "Creating backup",
      wifi_deploy: "Syncing Wifi Commands"
    }
  },
  assist: {
    label: "Key capture",
    waiting: "Waiting for keypress",
    exitEditMode: "Exit Edit mode to begin",
    captured: (label) => `Captured: ${label}`,
    notCaptured: "Not captured.",
    working: "Working\u2026",
    triggersReady: "Triggers ready for use",
    createTriggers: "Create MQTT Discovery triggers",
    startCapturing: "Start capturing commands",
    deviceDetectedTitle: "Sofabaton MQTT device detected.",
    close: "Close",
    alsoActivityTriggers: "Also create triggers for Activity changes.",
    seeDocs: "See documentation for this feature.",
    dontShowAgain: "Don't show this again for this device during this session.",
    detectedDevice: (name) => `Detected MQTT device: ${name}.`,
    lastCommand: (name) => `Last command: ${name}.`,
    existingTriggers: "Existing MQTT automation triggers were found.",
    noMqttCommands: "No MQTT commands discovered yet",
    deviceFallback: (id) => `Device ${id}`,
    unknownDevice: "Unknown device",
    commandFallback: (id) => `Command ${id}`,
    createdTriggers: (count, deviceLabel) => `Created ${count} MQTT Discovery triggers for ${deviceLabel}`,
    createdActivityTriggers: (count) => `Created ${count} activity triggers for X2 \u2192 Activities`,
    plusActivityTriggers: (count) => ` plus ${count} activity triggers`,
    allTriggersExist: (deviceLabel) => `All MQTT Discovery triggers already exist for ${deviceLabel}`,
    buttonFallback: "Button",
    activityFallbackLabel: "Activity",
    unknown: "Unknown",
    automationAssistName: "Automation Assist",
    notification: {
      title: "\u{1F6E0}\uFE0F Automation Assist",
      eventButton: (label) => `Button: ${label}`,
      eventCommand: (label) => `Command: ${label}`,
      eventActivity: (label) => `Activity Change: ${label}`,
      eventOther: (label) => `Event: ${label}`,
      header: (activityName, eventLabel) => `**Activity: ${activityName} | ${eventLabel}**`,
      headerDevice: (deviceName, eventLabel) => `**Device: ${deviceName} | ${eventLabel}**`,
      lovelaceHeading: "\u{1F4CB} **Lovelace button code**",
      lovelaceCopy: "*Copy this to your dashboard YAML:*",
      serviceHeading: "\u2699\uFE0F **Service call (automation)**",
      serviceCopy: "*Use this in your scripts or automations:*"
    }
  },
  editor: {
    fieldLabels: {
      entity: "Select a Sofabaton remote entity",
      theme: "Apply a theme to the card",
      use_background_override: "Customize background color",
      background_override: "Select background color",
      max_width: "Maximum card width (px)",
      key_style: "Button style"
    },
    generalOptionsTitle: "General options",
    keyCapture: "Key capture",
    keyCaptureDescription: "Send button presses to the hub: capture them to generate ready-to-use YAML for dashboard buttons and automations.",
    keyCaptureLearnMore: "Learn more about Key capture",
    keyCaptureDocsAria: "Key capture documentation",
    stylingOptions: "Styling options",
    keyStyleFlat: "Flat (matches the card background)",
    keyStyleTinted: "Tinted (buttons stand out from the background)",
    keyStyleElevated: "Elevated (tinted with a shadow)",
    keyStyleGlossy: "Glossy (shiny, curved buttons)",
    tintedPanels: "Tinted panels",
    tintedPanelsDescription: "Show a tinted background behind each group of buttons.",
    layoutOptions: "Layout options",
    layoutSelectLabel: "Layout",
    defaultLayoutOption: "Default activity layout",
    allDevicesOption: "Default device layout",
    commands: "Commands",
    power: "Power button",
    modeToggle: "Mode switch",
    deviceModeDescription: "Control one device configured on the hub, using that device's button assignments and complete command list.",
    longPress: "Enable hold-to-repeat",
    longPressDescription: "Hold a selected button to send its command repeatedly, as on the physical remote.",
    longPressButtons: "Buttons",
    enableDeviceMode: "Enable device mode",
    initialView: "Initial view",
    initialViewHelper: "What the card shows when it loads",
    openOnCurrentActivity: "Current activity",
    macrosFavoritesAsRows: "Macros/Favorites as rows",
    commandsAsRows: "Commands as rows",
    favoriteDeviceNames: "Show device names",
    rowOptions: (groupLabel2) => `${groupLabel2} options`,
    visibleRows: "Visible rows",
    moveGroupUp: (groupLabel2) => `Move ${groupLabel2} up`,
    moveGroupDown: (groupLabel2) => `Move ${groupLabel2} down`,
    fewerVisibleRows: "Fewer visible rows",
    moreVisibleRows: "More visible rows",
    reorderGroupHandle: (groupLabel2) => `Reorder ${groupLabel2} (arrow keys)`,
    macros: "Macros",
    favorites: "Favorites",
    volume: "Volume",
    channel: "Channel",
    mediaControls: "Playback",
    dvr: "DVR",
    numpad: "Number pad",
    touchpad: "Touchpad",
    resetDefaultLayout: "Reset layout",
    shortcutSlotLeft: "Left shortcut",
    shortcutSlotMiddle: "Middle shortcut",
    shortcutSlotRight: "Right shortcut",
    shortcutIcon: "Icon",
    shortcutCommand: "Command",
    shortcutReset: "Reset",
    shortcutCommandMissing: (id) => `Command ${id} (missing)`,
    shortcutsCommandsLoading: "Loading commands\u2026",
    shortcutsCommandsUnavailable: "This device's commands are not cached yet. Refresh this device in the Hub tab of the Sofabaton Control Panel, then reload the dashboard.",
    shortcutsCommandsError: "Could not load this device's commands. Reload the dashboard and try again.",
    noteDefaultLayout: "Used for activities without their own layout",
    noteDeviceDefaultLayout: "Used for devices without their own layout",
    noteCustomActivityLayout: "Using custom activity layout",
    noteCustomDeviceLayout: "Using custom device layout",
    noteUsingActivityDefault: "Using default activity layout",
    noteUsingDeviceDefault: "Using default device layout"
  },
  groups: {
    activity: "Activity/device",
    macro_favorites: "Macros/Favorites",
    macros_row: "Macros row",
    favorites_row: "Favorites row",
    dpad: "Direction pad",
    nav: "Back/Home/Menu",
    mid: "Volume/Channel",
    media: "Playback",
    colors: "Color buttons",
    abc: "A/B/C",
    shortcuts: "Shortcuts"
  },
  keys: {
    up: "Up",
    down: "Down",
    left: "Left",
    right: "Right",
    ok: "OK",
    back: "Back",
    home: "Home",
    menu: "Menu",
    volup: "Vol +",
    voldn: "Vol -",
    mute: "Mute",
    chup: "Ch +",
    chdn: "Ch -",
    guide: "Guide",
    dvr: "DVR",
    play: "Play",
    exit: "EXIT",
    rew: "Rewind",
    pause: "Pause",
    fwd: "Fast forward",
    red: "Red",
    green: "Green",
    yellow: "Yellow",
    blue: "Blue",
    a: "A",
    b: "B",
    c: "C",
    // X2 on-screen keypad; digits and dash stay untranslated like A/B/C.
    num0: "0",
    num1: "1",
    num2: "2",
    num3: "3",
    num4: "4",
    num5: "5",
    num6: "6",
    num7: "7",
    num8: "8",
    num9: "9",
    numdash: "-",
    numenter: "Enter"
  }
};
var TRANSLATIONS = {};
function registerRemoteCardTranslation(language, translation) {
  const lang = String(language || "").toLowerCase();
  if (!lang) return;
  TRANSLATIONS[lang] = translation;
  if (currentLanguage === lang || currentLanguage.split(/[-_]/)[0] === lang) {
    const active = resolveTranslation(currentLanguage);
    currentStrings = active ? deepMerge(REMOTE_CARD_STRINGS_EN, active) : REMOTE_CARD_STRINGS_EN;
  }
}
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function deepMerge(base, overlay) {
  if (!isPlainObject(overlay)) return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    if (value === void 0) continue;
    if (isPlainObject(value) && isPlainObject(base?.[key])) {
      out[key] = deepMerge(base[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}
var REMOTE_CARD_LOCALE_ALIASES = {
  "zh": "zh-hans",
  "zh-cn": "zh-hans",
  "zh-sg": "zh-hans"
};
function resolveTranslation(language) {
  const raw = String(language || "").toLowerCase().replaceAll("_", "-");
  const lang = REMOTE_CARD_LOCALE_ALIASES[raw] ?? (raw.startsWith("zh-hans-") ? "zh-hans" : raw);
  if (!lang) return null;
  if (TRANSLATIONS[lang]) return TRANSLATIONS[lang];
  const base = lang.split(/[-_]/)[0];
  if (base && TRANSLATIONS[base]) return TRANSLATIONS[base];
  return null;
}
var currentLanguage = "en";
var currentStrings = REMOTE_CARD_STRINGS_EN;
function setRemoteCardLanguage(language) {
  const lang = String(language || "en").toLowerCase();
  if (lang === currentLanguage) return false;
  currentLanguage = lang;
  const translation = resolveTranslation(lang);
  currentStrings = translation ? deepMerge(REMOTE_CARD_STRINGS_EN, translation) : REMOTE_CARD_STRINGS_EN;
  return true;
}
function remoteCardLanguage() {
  return currentLanguage;
}
function remoteCardDirection() {
  const base = currentLanguage.split(/[-_]/)[0];
  return ["ar", "fa", "he", "ps", "ur"].includes(base) ? "rtl" : "ltr";
}
function str() {
  return currentStrings;
}
function isLocalizedPoweredOffLabel(label) {
  const s7 = String(label || "").trim().toLowerCase();
  if (!s7) return false;
  if (s7 === REMOTE_CARD_STRINGS_EN.card.poweredOff.toLowerCase()) return true;
  return s7 === currentStrings.card.poweredOff.toLowerCase();
}

// remote-card/src/remote-card-editor-layout.ts
function deviceStoredLayerKey(selection) {
  const id = parseDeviceLayoutKey(selection);
  return id == null ? "default" : String(id);
}
function layoutHasCustomOverride(config, selection) {
  if (isDeviceLayoutKey(selection)) {
    return Boolean(storedDeviceLayer(config, deviceStoredLayerKey(selection)));
  }
  const layouts = config?.layouts;
  if (!layouts || typeof layouts !== "object") return false;
  const key = String(selection ?? "");
  const override = layouts[key] ?? (Number.isFinite(Number(selection)) ? layouts[Number(selection)] : null);
  return Boolean(override && typeof override === "object");
}
function layoutSelectionNote(config, selection, strings = str()) {
  const e6 = strings.editor;
  if (selection === "default") {
    return e6.noteDefaultLayout;
  }
  if (selection === DEVICE_DEFAULT_LAYOUT_KEY) {
    return e6.noteDeviceDefaultLayout;
  }
  const isDevice = isDeviceLayoutKey(selection);
  if (layoutHasCustomOverride(config, selection)) {
    return isDevice ? e6.noteCustomDeviceLayout : e6.noteCustomActivityLayout;
  }
  return isDevice ? e6.noteUsingDeviceDefault : e6.noteUsingActivityDefault;
}
function editorActivitiesFromState(state) {
  const list = state?.attributes?.activities;
  if (!Array.isArray(list)) return [];
  return list.map((activity) => ({
    id: Number(activity?.id),
    name: String(activity?.name ?? "")
  })).filter((activity) => Number.isFinite(activity.id) && activity.name);
}
function editorDevicesFromState(state) {
  const list = state?.attributes?.devices;
  if (!Array.isArray(list)) return [];
  return list.map((device) => ({
    id: Number(device?.id),
    name: String(device?.name ?? "")
  })).filter((device) => Number.isFinite(device.id) && device.name);
}
function layoutConfigForSelection(config, selection) {
  if (selection === "default") {
    return layoutDefaultConfig(config);
  }
  if (isDeviceLayoutKey(selection)) {
    return layoutConfigForDevice(config, parseDeviceLayoutKey(selection));
  }
  return layoutConfigForActivity(config, selection);
}
var ACTIVITY_LAYOUT_DEFAULTS = Object.freeze({
  show_activity: true,
  show_dpad: true,
  show_nav: true,
  show_mid: true,
  show_volume: true,
  show_channel: true,
  show_media: true,
  show_dvr: true,
  show_colors: true,
  show_abc: true,
  show_numpad: true,
  show_touchpad: true,
  show_macros_button: true,
  show_favorites_button: true,
  show_device_toggle: true,
  mf_as_rows: false,
  mf_row_visible_rows: DEFAULT_ROW_VISIBLE_ROWS,
  show_favorite_device_names: false,
  group_order: Object.freeze(DEFAULT_GROUP_ORDER.slice())
});
var sameLayoutValue = (a4, b3) => JSON.stringify(a4) === JSON.stringify(b3);
function effectiveValueFor(key, raw, defaults) {
  switch (key) {
    case "show_volume":
      return volumeGroupEnabled(raw);
    case "show_channel":
      return channelGroupEnabled(raw);
    case "show_macros_button":
      return macrosButtonEnabled(raw);
    case "show_favorites_button":
      return favoritesButtonEnabled(raw);
    case "group_order":
      return normalizedGroupOrder(raw.group_order);
    default:
      return raw[key] !== void 0 ? raw[key] : defaults[key];
  }
}
function pruneLayoutLayer(layer, rawBase, defaults) {
  const pruned = {};
  const withLayer = { ...rawBase, ...layer };
  for (const [key, value] of Object.entries(layer)) {
    if (value === void 0) continue;
    const without = { ...withLayer };
    if (rawBase[key] !== void 0) {
      without[key] = rawBase[key];
    } else {
      delete without[key];
    }
    const kept = effectiveValueFor(key, withLayer, defaults);
    const dropped = effectiveValueFor(key, without, defaults);
    if (dropped !== void 0 && sameLayoutValue(kept, dropped)) continue;
    pruned[key] = value;
  }
  return pruned;
}
function setOrDelete(target, key, value) {
  if (Object.keys(value).length) {
    target[key] = value;
  } else {
    delete target[key];
  }
}
function applyLayoutConfigPatch(config, selection, patch) {
  const next = { ...config || {} };
  if (isDeviceLayoutKey(selection)) {
    const layerKey = deviceStoredLayerKey(selection);
    const block = { ...next.device_mode || {} };
    const layouts2 = { ...block.layouts || {} };
    const current = resolveStoredDeviceLayer(storedDeviceLayer(next, layerKey));
    const rawBase = layerKey === "default" ? {} : resolveStoredDeviceLayer(storedDeviceLayer(next, "default"));
    const merged2 = pruneLayoutLayer(
      { ...current, ...patch },
      rawBase,
      DEVICE_LAYOUT_DEFAULTS
    );
    setOrDelete(layouts2, layerKey, toStoredDeviceLayer(merged2));
    setOrDelete(block, "layouts", layouts2);
    setOrDelete(next, "device_mode", block);
    return { nextConfig: next };
  }
  if (selection === "default") {
    const defaultLayout = next.layouts?.default;
    const existing2 = defaultLayout && typeof defaultLayout === "object" ? defaultLayout : {};
    const merged2 = pruneLayoutLayer(
      { ...layoutBaseConfig(next), ...existing2, ...patch },
      {},
      ACTIVITY_LAYOUT_DEFAULTS
    );
    for (const key of LAYOUT_KEYS) delete next[key];
    const layouts2 = { ...next.layouts || {} };
    setOrDelete(layouts2, "default", merged2);
    setOrDelete(next, "layouts", layouts2);
    return { nextConfig: next };
  }
  const layouts = { ...next.layouts || {} };
  const selectionKey = String(selection);
  const existing = layouts[selectionKey] && typeof layouts[selectionKey] === "object" ? layouts[selectionKey] : {};
  const merged = pruneLayoutLayer(
    { ...existing, ...patch },
    layoutDefaultConfig(next),
    ACTIVITY_LAYOUT_DEFAULTS
  );
  setOrDelete(layouts, selectionKey, merged);
  setOrDelete(next, "layouts", layouts);
  return { nextConfig: next };
}
function groupOrderListForEditor(config, selection) {
  const layout = layoutConfigForSelection(config, selection);
  return normalizedGroupOrder(layout?.group_order);
}
function editorGroupVisible(config, selection, key, isX2) {
  if (!isX2 && key === "abc") return false;
  const device = isDeviceLayoutKey(selection);
  if (key === "shortcuts") return device;
  const rows = mfAsRowsForEditor(config, selection);
  if (key === "macro_favorites") return !rows;
  if (key === "macros_row") return rows;
  if (key === "favorites_row") return !device && rows;
  return true;
}
function resetEditorLayout(config, selection) {
  const next = { ...config };
  if (isDeviceLayoutKey(selection)) {
    const block = { ...next.device_mode || {} };
    const layouts = { ...block.layouts || {} };
    delete layouts[deviceStoredLayerKey(selection)];
    setOrDelete(block, "layouts", layouts);
    setOrDelete(next, "device_mode", block);
  } else {
    const layouts = { ...next.layouts || {} };
    delete layouts[selection];
    if (selection === "default") for (const key of LAYOUT_KEYS) delete next[key];
    else if (Number.isFinite(Number(selection))) delete layouts[String(Number(selection))];
    setOrDelete(next, "layouts", layouts);
  }
  return next;
}
function groupLabel(key, strings = str()) {
  return strings.groups[key] || key;
}
function isGroupEnabled(config, selection, key) {
  const prop = GROUP_VISIBILITY_KEYS[key];
  if (!prop) return true;
  const layout = layoutConfigForSelection(config, selection);
  return layout?.[prop] ?? true;
}
function macroTogglePatch(enabled) {
  return { show_macros_button: !!enabled };
}
function favoritesTogglePatch(enabled) {
  return { show_favorites_button: !!enabled };
}
function commandsEnabled(config, selection) {
  return commandsButtonEnabled(layoutConfigForSelection(config, selection));
}
function commandsTogglePatch(enabled) {
  return { show_commands_button: !!enabled };
}
function powerEnabled(config, selection) {
  return powerButtonEnabled(layoutConfigForSelection(config, selection));
}
function powerTogglePatch(enabled) {
  return { show_power_button: !!enabled };
}
function applyShortcutSlotPatch(config, deviceId, slot, value) {
  const next = { ...config || {} };
  const block = { ...next.device_mode || {} };
  const shortcuts = {
    ...block.shortcuts || {}
  };
  const key = String(deviceId);
  const entry = {
    ...shortcuts[key] || {}
  };
  const normalized = normalizedShortcutSlot(value);
  if (normalized) {
    entry[slot] = normalized;
  } else {
    delete entry[slot];
  }
  setOrDelete(shortcuts, key, entry);
  setOrDelete(block, "shortcuts", shortcuts);
  setOrDelete(next, "device_mode", block);
  return { nextConfig: next };
}
function deviceToggleEnabledForEditor(config, selection) {
  return deviceToggleEnabled(layoutConfigForSelection(config, selection));
}
function deviceTogglePatch(enabled) {
  return { show_device_toggle: !!enabled };
}
function mfAsRowsForEditor(config, selection) {
  return mfAsRows(layoutConfigForSelection(config, selection));
}
function mfRowVisibleRowsForEditor(config, selection) {
  return mfRowVisibleRows(layoutConfigForSelection(config, selection));
}
var MF_MENU_KEYS = /* @__PURE__ */ new Set([
  "macro_favorites",
  "favorites_row"
]);
function favoriteDeviceNamesForEditor(config, selection) {
  return favoriteDeviceNamesEnabled(layoutConfigForSelection(config, selection));
}
function favoriteDeviceNamesPatch(enabled) {
  return { show_favorite_device_names: !!enabled };
}
function mfAsRowsPatch(enabled) {
  return { mf_as_rows: !!enabled };
}
function mfRowVisibleRowsPatch(value) {
  return { mf_row_visible_rows: value };
}
function volumeTogglePatch(enabled) {
  return { show_volume: !!enabled };
}
function channelTogglePatch(enabled) {
  return { show_channel: !!enabled };
}
function numpadEnabledForEditor(config, selection) {
  return numpadEnabled(layoutConfigForSelection(config, selection));
}
function numpadTogglePatch(enabled) {
  return { show_numpad: !!enabled };
}
function touchpadEnabledForEditor(config, selection) {
  return touchpadEnabled(layoutConfigForSelection(config, selection));
}
function touchpadTogglePatch(enabled) {
  return { show_touchpad: !!enabled };
}
function dvrTogglePatch(enabled) {
  return {
    show_dvr: !!enabled
  };
}
function groupEnabledPatch(key, enabled) {
  const prop = GROUP_VISIBILITY_KEYS[key];
  return prop ? { [prop]: !!enabled } : null;
}
function moveVisibleGroup(order, isVisible, fromVisible, toVisible) {
  const visibleOrder = order.filter(isVisible);
  if (!Number.isInteger(fromVisible) || !Number.isInteger(toVisible) || fromVisible < 0 || fromVisible >= visibleOrder.length || toVisible < 0 || toVisible >= visibleOrder.length || fromVisible === toVisible) {
    return null;
  }
  const nextVisible = visibleOrder.slice();
  const [moved] = nextVisible.splice(fromVisible, 1);
  nextVisible.splice(toVisible, 0, moved);
  let vi = 0;
  return order.map((key) => isVisible(key) ? nextVisible[vi++] : key);
}

// remote-card/src/remote-card-compat.ts
function hubVersionFromState(remoteState) {
  return String(remoteState?.attributes?.hub_version || "").toUpperCase();
}
function hubVersionFor(hass, entityId) {
  const resolved = String(entityId || "").trim();
  if (!resolved) return "";
  return hubVersionFromState(hass?.states?.[resolved]);
}
function isX2Hub(hubVersion, hubIntegration) {
  if (hubIntegration) return true;
  return hubVersion.includes("X2");
}
function supportsUnicodeCommandNames(hubVersion, hubIntegration) {
  return isX2Hub(hubVersion, hubIntegration) || hubVersion.includes("X1S");
}
function selectItemTagName() {
  return customElements.get("ha-dropdown-item") ? "ha-dropdown-item" : "mwc-list-item";
}
function selectOpenEvents() {
  return customElements.get("ha-dropdown-item") ? ["wa-open"] : ["opened"];
}
function selectCloseEvents() {
  return customElements.get("ha-dropdown-item") ? ["wa-close"] : ["closed"];
}
function selectValueCompat(value, options = []) {
  const resolvedValue = String(value ?? "");
  const useDropdownItems = Boolean(customElements.get("ha-dropdown-item"));
  if (!useDropdownItems) return resolvedValue;
  const selectedOption = options.find(
    (option) => String(option?.value ?? "") === resolvedValue
  );
  return selectedOption ? String(selectedOption.label ?? selectedOption.value ?? "") : resolvedValue;
}
async function ensureHaElements() {
  const dropdownItemTag = selectItemTagName();
  await Promise.all([
    customElements.whenDefined("ha-icon"),
    customElements.whenDefined("ha-select"),
    customElements.whenDefined(dropdownItemTag).catch(() => {
    })
    // optional
  ]);
}

// remote-card/src/remote-card-styles.ts
var REMOTE_CARD_CSS = `
      :host {
        --sb-group-radius: var(--ha-card-border-radius, 18px);
        --remote-max-width: 360px;
        --remote-zoom: 1;
        /* Hover / press overlays for keys and drawer buttons, derived from
           the theme's text colour (see sb-key-button.ts). Declared on
           .wrap below so a card-level theme applied on ha-card is seen. */

        display: block;
      }

      ha-card {
        width: 100%;
        max-width: var(--remote-max-width);
        transform: scale(var(--remote-zoom));
        transform-origin: top center;
        margin-left: auto;
        margin-right: auto;
        --sb-key-font-size: clamp(11px, 7cqw, 50px);
        --sb-tab-font-size: clamp(14px, 4cqw, 20px);
        --sb-tab-height: clamp(32px, 9cqw, 44px);
        --sb-color-key-min-height: clamp(12px, 3.2cqw, 20px);
        container-type: inline-size;
      }

      /* Theme-resilience tokens, one level below ha-card (where a card-level
         theme: config lands as inline variables) so both global and card-level
         themes feed them. --secondary-text-color is floored toward primary
         text: themes like Caule alias it to their disabled grey. */
      ha-card { --sb-theme-secondary-text: var(--secondary-text-color); }
      .wrap {
        --secondary-text-color: color-mix(in srgb, var(--sb-theme-secondary-text) 40%, var(--primary-text-color));
        /* Overlay/tint base: the text colour, unless a background override
           contradicts the page theme, in which case _applyLocalTheme sets
           --sb-overlay-base from the override's own luminance. */
        --sb-tint-base: var(--sb-overlay-base, var(--primary-text-color));
        --sb-overlay-hover: color-mix(in srgb, var(--sb-tint-base) 10%, transparent);
        --sb-overlay-press: color-mix(in srgb, var(--sb-tint-base) 18%, transparent);
        --sb-accent-text: color-mix(in srgb, var(--primary-color) 35%, var(--primary-text-color));
        /* Field surface for native inputs (the commands filter): the card
           surface with a 6% text tint, same recipe as the control panel.
           The theme's input fill is not trusted (Caule aliases it to the
           primary colour, glass themes set it transparent). */
        --sb-field-surface: color-mix(in srgb, var(--sb-tint-base) 6%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color))));
        /* Raised-surface pair used by key_style tinted/elevated. Computed
           here (not on the consumers) so redefining --ha-card-background on
           a drawer button from it is not a self-reference. */
        --sb-key-surface: color-mix(in srgb, var(--sb-tint-base) 8%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color))));
        --sb-key-border: color-mix(in srgb, var(--sb-tint-base) 20%, transparent);
        /* Dialog surface: HA's own ha-dialog chain, not the card surface.
           Glass themes make --ha-card-background see-through and keep
           the dialog surface readable (opaque, or translucent with a
           --ha-dialog-surface-backdrop-filter blur). */
        --sb-dialog-surface: var(--ha-dialog-surface-background, var(--mdc-theme-surface, var(--card-background-color, var(--primary-background-color, #fff))));
        --sb-dialog-backdrop-filter: var(--ha-dialog-surface-backdrop-filter, none);
        /* Glossy: a vertical curve of the same tint (bright top, dark
           bottom) plus specular inset highlights. A gradient is legal here
           because every consumer puts the token in a background shorthand. */
        --sb-key-surface-glossy: linear-gradient(180deg,
          color-mix(in srgb, var(--sb-tint-base) 18%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color)))) 0%,
          color-mix(in srgb, var(--sb-tint-base) 8%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color)))) 48%,
          color-mix(in srgb, var(--sb-tint-base) 2%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color)))) 100%);
        --sb-key-gloss-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.30),
          inset 0 6px 10px -6px rgba(255, 255, 255, 0.18),
          inset 0 -2px 4px rgba(0, 0, 0, 0.22),
          0 2px 6px rgba(0, 0, 0, 0.18);
        /* Panel surface used by key_style "panel": the control panel's dock
           recipe (card-styles.ts .card-topbar/.card-bottom-dock) \u2014 a subtle
           8%\u21924% accent gradient into the card background with a softened
           divider border \u2014 so both cards share one surface language. Subtle
           enough that the theme's text and icon colours read on it
           unchanged. A gradient is legal here because every consumer puts
           the token in a background shorthand. */
        --sb-panel-surface: linear-gradient(180deg,
          color-mix(in srgb, var(--primary-color) 8%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color)))),
          color-mix(in srgb, var(--primary-color) 4%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color)))));
        --sb-panel-border: color-mix(in srgb, var(--divider-color) 82%, transparent);
      }
      .wrap { padding: 12px; display: grid; gap: 12px; position: relative; }
      /* key_style: raise the keys off the card. The tint is mixed from the
         theme's TEXT colour, so it lands on the right side of any palette
         (8% white over a true-black card is a clearly raised #141414; 8%
         black over white a soft grey) and stays below the 10%/18% hover and
         press overlays, which stack on top of it. The floored border keeps
         a visible outline even where the theme's divider matches its
         background. Colour keys and the Macros/Favorites tabs declare their
         own --sb-control-* values closer to the element and are unaffected.
         "Elevated" adds a shadow, which only reads on light surfaces
         (nothing renders darker than a black card); the tint carries dark
         themes. */
      .wrap--keys-tinted,
      .wrap--keys-elevated {
        --sb-control-background: var(--sb-key-surface);
        --sb-control-border-color: var(--sb-key-border);
      }
      .wrap--keys-glossy {
        --sb-control-background: var(--sb-key-surface-glossy);
        --sb-control-border-color: var(--sb-key-border);
        --sb-control-box-shadow: var(--sb-key-gloss-shadow);
      }
      .wrap--keys-elevated {
        --sb-control-box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.10);
      }
      /* The drawer headers (Macros/Favorites bar and the device-mode
         Commands bar reuse .macroFavorites) and the buttons inside the
         drawers ride along with key_style: same raised surface and floored
         border as the keys. The drawer panel itself (.mf-overlay) stays on
         the card background so the buttons read as raised on it. The tab
         buttons inside the bar keep their transparent --sb-control-* (the
         BAR is the surface). Drawer buttons are ha-cards, so their tokens
         are redefined from the pair computed on .wrap. */
      .wrap--keys-tinted .macroFavorites,
      .wrap--keys-elevated .macroFavorites {
        background: var(--sb-key-surface);
        border-color: var(--sb-key-border);
      }
      .wrap--keys-glossy .macroFavorites {
        background: var(--sb-key-surface-glossy);
        border-color: var(--sb-key-border);
        box-shadow: var(--sb-key-gloss-shadow);
      }
      .wrap--keys-tinted .drawer-btn,
      .wrap--keys-elevated .drawer-btn {
        --ha-card-background: var(--sb-key-surface);
        --ha-card-border-color: var(--sb-key-border);
      }
      .wrap--keys-glossy .drawer-btn {
        --ha-card-background: var(--sb-key-surface-glossy);
        --ha-card-border-color: var(--sb-key-border);
        --ha-card-box-shadow: var(--sb-key-gloss-shadow);
      }
      .wrap--keys-elevated .macroFavorites {
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.10);
      }
      .wrap--keys-elevated .drawer-btn {
        --ha-card-box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.10);
      }
      /* Tinted panels (the former key_style "panel", now an independent
         switch so it combines with any key style): the
         bordered group containers take the dock surface. With flat keys
         the keys KEEP the card background and read as card-coloured
         cutouts on a softly accent-tinted panel; with a tinted/elevated/
         glossy key style the keys keep that style's raised surface and
         the panels tint the ground behind them. The tint is subtle
         enough that no text or icon colour needs to change. Container-
         less keys (the nav .row3 and the device-mode power key) take
         the panel surface directly, but only under flat keys - a real
         key style owns their surface. These rules sit AFTER the
         key-style .macroFavorites rules so the bar counts as a
         container (panel surface) when both are on. */
      .wrap--panels .dpad,
      .wrap--panels .mid,
      .wrap--panels .media,
      .wrap--panels .colors,
      .wrap--panels .abc {
        background: var(--sb-panel-surface);
        border-color: var(--sb-panel-border);
      }
      .wrap--panels:not(.wrap--keys-tinted):not(.wrap--keys-elevated):not(.wrap--keys-glossy) .row3,
      .wrap--panels:not(.wrap--keys-tinted):not(.wrap--keys-elevated):not(.wrap--keys-glossy) .sb-power-key {
        --sb-control-background: var(--sb-panel-surface);
        --sb-control-border-color: var(--sb-panel-border);
      }
      .wrap--panels .macroFavorites {
        background: var(--sb-panel-surface);
        border-color: var(--sb-panel-border);
      }
      .wrap--panels .macroFavoritesButton + .macroFavoritesButton {
        border-left-color: var(--sb-panel-border);
      }
      .wrap--panels .macroFavoritesButton:first-child {
        border-right-color: var(--sb-panel-border);
      }
      .wrap--panels .mf-overlay {
        --sb-drawer-layer: var(--sb-panel-surface);
        border-color: var(--sb-panel-border);
      }
      /* drawer-up re-declares border-top with the divider colour at higher
         specificity; keep it on the panel border. */
      .wrap--panels .mf-container.drawer-up .mf-overlay {
        border-top-color: var(--sb-panel-border);
      }
      .layout-container { display: grid; gap: 12px; }
      .layout-overlay {
        position: absolute;
        opacity: 1;
        transition: opacity 240ms ease;
        pointer-events: none;
        z-index: 2;
      }
      .layout-overlay--fade { opacity: 0; }
      @media (prefers-reduced-motion: reduce) {
        .layout-overlay { transition: none; }
      }
      ha-select { width: 100%; }

      /* HA 2026.04 introduced --ha-color-form-background (used by ha-combo-box-item
         inside ha-select). Community themes predate this variable so it falls back
         to the built-in light default (rgb(243,243,243)) even in dark themes.
         Override it here with theme-aware fallbacks so the field matches the theme. */
      .sb-activity-select {
        --ha-color-form-background: var(--input-fill-color, var(--secondary-background-color, rgb(243, 243, 243)));
        /* Dropdown item text. HA declares these derived tokens on <html> as
           var(--primary-text-color), where they resolve once against the
           GLOBAL theme and descendants inherit the resolved color. A per-card
           theme / background override rewrites --primary-text-color on the
           card only, so the menu panel (which re-reads --card-background-color
           locally) follows the card while the item text stays the global
           theme's color: dark text on a dark panel. Re-declaring the tokens
           here makes them resolve against the card-local text color. No-op
           without a local override. Covers both dropdown generations:
           ha-dropdown-item (wa) and mwc-list-item (mdc). */
        --wa-color-text-normal: var(--primary-text-color);
        --wa-color-text-quiet: var(--secondary-text-color);
        --mdc-theme-text-primary-on-background: var(--primary-text-color);
        --mdc-theme-text-secondary-on-background: var(--secondary-text-color);
        /* Field label ("Activity" / "Device") and value. HA chains these to
           --input-label-ink-color / --input-ink-color on <html>, so a
           card-level theme never reaches them, and some themes (Caule) map
           the label to their disabled grey. Derive both from the card's
           own text colour instead. */
        --mdc-select-label-ink-color: color-mix(in srgb, var(--primary-text-color) 85%, transparent);
        --mdc-select-ink-color: var(--primary-text-color);
        --mdc-select-dropdown-icon-color: color-mix(in srgb, var(--primary-text-color) 70%, transparent);
        /* Menu item hover / selected fills. HA's ha-dropdown-item paints
           --ha-color-fill-neutral-quiet-hover (light grey under any flat
           theme, since flat themes run in light mode) behind item text that
           is now the card's text colour: under Caule both are ~#e5e5e5.
           Derive the fills from the card's own colours instead, as
           translucent tints over the menu panel. The selected item's text
           follows the accent-text rule (not pure primary colour). */
        --ha-color-fill-neutral-quiet-resting: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
        --ha-color-fill-neutral-quiet-hover: color-mix(in srgb, var(--primary-text-color) 12%, transparent);
        --ha-color-fill-primary-quiet-resting: color-mix(in srgb, var(--primary-color) 14%, transparent);
        --ha-color-fill-primary-quiet-hover: color-mix(in srgb, var(--primary-color) 24%, transparent);
        /* wa-dropdown-item paints :host(:hover) and :focus-visible with
           --wa-color-neutral-fill-normal (HA: --ha-color-fill-neutral-normal-resting). */
        --ha-color-fill-neutral-normal-resting: color-mix(in srgb, var(--primary-text-color) 12%, transparent);
        --ha-color-fill-neutral-normal-hover: color-mix(in srgb, var(--primary-text-color) 18%, transparent);
        --wa-color-neutral-fill-normal: var(--ha-color-fill-neutral-normal-resting);
        --wa-color-neutral-fill-quiet: var(--ha-color-fill-neutral-quiet-hover);
        --wa-color-brand-fill-quiet: var(--ha-color-fill-primary-quiet-hover);
        --mdc-ripple-color: var(--primary-text-color);
        --sb-select-selected-text: var(--sb-accent-text, color-mix(in srgb, var(--primary-color) 35%, var(--primary-text-color)));
      }
      /* Outer-scope rule on the item host beats ha-dropdown-item's
         :host([selected]) { color: var(--primary-color) }. */
      .sb-activity-select ha-dropdown-item[selected],
      .sb-activity-select mwc-list-item[selected],
      .sb-activity-select mwc-list-item[activated] {
        color: var(--sb-select-selected-text);
      }

      .activityRow {
        display: grid;
        grid-template-columns: 1fr;
        position: relative;
        z-index: 3;
        /* One bottom line for the whole row. The select's field (HA's
           ha-picker-field) paints 1px --ha-color-border-neutral-loud at rest
           and 2px --mdc-theme-primary when focused; HA declares that chain on
           <html>, so under a card-level theme it resolved to the PAGE's
           primary (HA blue). Both tokens are re-declared below from these
           row tokens, and the mode toggle draws the same line so the two
           read as one control. */
        --sb-field-line: color-mix(in srgb, var(--primary-text-color) 42%, transparent);
        --sb-field-line-active: var(--primary-color);
      }
      .activityRow .sb-activity-select {
        --ha-color-border-neutral-loud: var(--sb-field-line);
        --mdc-theme-primary: var(--sb-field-line-active);
        --mdc-select-idle-line-color: var(--sb-field-line);
        --mdc-select-hover-line-color: var(--sb-field-line);
      }
      /* Long activity/device names ellipsize inside the select instead of
         pushing the card wider (grid items default to min-width auto). The
         same overflow clip also gives the field the theme's corner radius:
         rounding the HOST and zeroing the inner mdc shape token works for
         both ha-select generations (mdc and ha-picker-field) without
         knowing their internal shape tokens. The host paints the form
         background so any residual inner rounding never shows as notched
         corners. */
      .activityRow .sb-activity-select {
        min-width: 0;
        overflow: hidden;
        border-radius: var(--sb-group-radius);
        --mdc-shape-small: 0px;
        background: var(--ha-color-form-background);
      }

      /* Device mode: the toggle fuses to the select's left edge. */
      .activityRow--with-toggle {
        grid-template-columns: auto 1fr;
      }
      .sb-mode-toggle {
        width: 48px;
        align-self: stretch;
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        cursor: pointer;
        color: var(--primary-text-color);
        background: var(--input-fill-color, var(--secondary-background-color, rgb(243, 243, 243)));
        border: none;
        border-inline-end: 1px solid var(--divider-color);
        /* Same line as the field, drawn as an inset shadow so the 1px -> 2px
           active state never shifts layout. */
        box-shadow: inset 0 -1px 0 var(--sb-field-line);
        transition: box-shadow 180ms ease-in-out, background 120ms ease;
        /* One fused control with the select: the outer (inline-start) side
           follows the theme radius, the side meeting the select stays
           square. Logical corners keep the fused edge correct in RTL,
           where the toggle sits visually on the right. */
        border-start-start-radius: var(--sb-group-radius);
        border-end-start-radius: var(--sb-group-radius);
        border-start-end-radius: 0;
        border-end-end-radius: 0;
        -webkit-tap-highlight-color: transparent;
      }
      .sb-mode-toggle:hover {
        background: color-mix(in srgb, var(--primary-text-color) 10%, var(--input-fill-color, var(--secondary-background-color, rgb(243, 243, 243))));
      }
      .sb-mode-toggle:active {
        transform: scale(0.97);
        background: color-mix(in srgb, var(--primary-text-color) 18%, var(--input-fill-color, var(--secondary-background-color, rgb(243, 243, 243))));
      }
      .sb-mode-toggle[disabled] {
        opacity: 0.5;
        cursor: default;
      }
      .sb-mode-toggle:focus-visible {
        outline: none;
      }
      /* The toggle's line follows the field: focused field (HA keeps the
         field focused after the menu closes, so does this), open menu, or
         keyboard focus on the toggle itself. */
      .activityRow--with-toggle:has(.sb-activity-select:focus-within) .sb-mode-toggle,
      .activityRow--with-toggle.activityRow--menu-open .sb-mode-toggle,
      .sb-mode-toggle:focus-visible {
        box-shadow: inset 0 -2px 0 var(--sb-field-line-active);
      }
      /* The select's corners on the fused edge go flat so toggle + select
         read as one control. */
      .activityRow--with-toggle .sb-activity-select {
        border-start-start-radius: 0;
        border-end-start-radius: 0;
      }

      /* Device mode: Commands drawer (one command per row + filter input).
         Compound selector: the base .mf-grid two-column rule sits LATER in
         this sheet and would win at equal specificity. Responsive columns:
         one full-width command per row on narrow cards (~230px), two per
         row once the card has the width for it (~300px+). */
      .mf-grid.mf-grid--commands {
        grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
      }
      .mf-grid--commands .drawer-btn .name {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sb-commands-filter {
        width: 100%;
        box-sizing: border-box;
        margin-bottom: 8px;
        padding: 8px 12px;
        font: inherit;
        font-size: 13px;
        color: var(--primary-text-color);
        background: var(--sb-field-surface, var(--input-fill-color, var(--secondary-background-color, rgb(243, 243, 243))));
        border: 1px solid var(--sb-key-border, var(--divider-color));
        border-radius: var(--sb-group-radius);
        outline: none;
      }
      .sb-commands-filter:focus {
        border-color: var(--primary-color, #03a9f4);
      }
      .sb-commands-filter::placeholder {
        color: var(--secondary-text-color);
        opacity: 0.8;
      }
      /* The card sets an inline max-height from the measured viewport space
         (commandsOverlayMaxHeight); this only keeps the filter pinned. */
      .mf-overlay--commands .sb-commands-filter {
        position: sticky;
        top: 0;
        z-index: 1;
      }

      .automationAssist {
        display: grid;
        gap: 4px;
        padding: 12px;
        border-radius: var(--sb-group-radius);
        border: 1px solid color-mix(in srgb, var(--primary-color) 25%, transparent);
        background: color-mix(in srgb, var(--primary-color) 8%, transparent);
      }

      .automationAssist__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }

      .automationAssist__label {
        font-size: 13px;
        font-weight: 600;
      }

      .automationAssist__status {
        font-size: 12px;
        opacity: 0.75;
        min-height: 14px; /* reserves 1 line so height doesn't jump */
      }

      /* small pill button */
      .automationAssist__startBtn {
        border: 1px solid color-mix(in srgb, var(--primary-color) 35%, transparent);
        background: color-mix(in srgb, var(--primary-color) 10%, transparent);
        color: var(--primary-text-color);
        border-radius: 999px;
        padding: 2px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        line-height: 1;
      }

      .automationAssist__mqttBtn {
        border: 1px solid color-mix(in srgb, var(--primary-color) 35%, transparent);
        background: color-mix(in srgb, var(--primary-color) 10%, transparent);
        color: var(--primary-text-color);
        border-radius: 999px;
        margin:10px;
        padding: 10px 10px;
        font-size: 16px;
        font-weight: 600;
        cursor: pointer;
        line-height: 1;
      }

      .automationAssist__startBtn:hover {
        background: color-mix(in srgb, var(--primary-color) 16%, transparent);
      }

      .automationAssist__startBtn:active {
        transform: scale(0.98);
      }

      .automationAssist__startBtn[disabled] {
        opacity: 0.5;
        cursor: default;
      }

      .automationAssist__mqttBtn[disabled] {
        opacity: 0.5;
        cursor: default;
      }


 	  /* Loading feedback lives INSIDE the control's silhouette: an overlay
	     spanning the whole activity row (select alone, or the fused
	     toggle+select pair), rounded and clipped like the control, painting
	     only a bottom band. The band's ends follow the theme's curve, where
	     the old detached full-width bar stuck out past the rounded corners.
	     The row itself must never clip (the dropdown menu renders inside it
	     on the mdc generation), so the overlay clips itself instead. */
	  .loadIndicator {
	    visibility: hidden;
	    position: absolute;
	    inset: 0;
	    border-radius: var(--sb-group-radius);
	    overflow: hidden;
	    pointer-events: none;
	  }

	  .loadIndicator::before {
	    content: "";
	    position: absolute;
	    inset-inline: 0;
	    bottom: 0;
	    height: 4px;
	  }

	  .loadIndicator.is-loading {
	    visibility: visible;
	  }

	  .loadIndicator.is-loading::before {
	    background: var(--primary-color, #03a9f4);
	    background-image: linear-gradient(
  		  90deg,
		  transparent,
		  rgba(255, 255, 255, 0.4),
		  transparent
	    );
	    background-size: 200% 100%;
	    background-repeat: no-repeat;
	    animation: sb-shimmer 1.5s infinite linear;
	  }

	  @keyframes sb-shimmer {
	    0% {
		  background-position: -200% 0;
	    }
	    100% {
		  background-position: 200% 0;
	    }
	  }

			.remote { 
        position: relative;
        z-index: 0; /* Base layer */
        display: grid; 
        gap: 12px; 
      }

      /* Group containers - border radius matches theme */
      .dpad, .mid, .media, .colors, .abc {
        border: 1px solid var(--divider-color);
        border-radius: var(--sb-group-radius);
      }

			.macroFavoritesGrid {
        display: grid !important;
        grid-template-columns: 1fr 1fr !important; 
        width: 100% !important;
      }
			.macroFavoritesGrid.single {
        grid-template-columns: 1fr !important;
      }
			.macroFavoritesGrid.single .macroFavoritesButton + .macroFavoritesButton {
        border-left: none;
      }
			.macroFavoritesGrid.single .macroFavoritesButton:first-child {
        border-right: none;
      }
			.macroFavoritesButton {
        cursor: pointer;
        /* Tighter side padding than the default keys: at the 230px minimum
           card width each tab's text budget is ~81px minus the chevron
           reserve, and the longest tab labels (nl "Favorieten", en-GB
           "Favourites", ~65px at 14px Roboto) need the extra 4px to render
           without an ellipsis at the 14px font floor. */
        --sb-control-padding-inline: 8px;
        /* No padding: the inner control carries the hover/press overlay, so
           it must fill the whole cell or the highlight renders as an inset
           band instead of covering the full tab. */
        padding: 0;
        box-sizing: border-box;
        height: var(--sb-tab-height);
        display: block !important;
        position: relative;
        overflow: hidden;
        transition: background 0.2s ease;
        --sb-control-box-shadow: none;
        --sb-control-border-width: 0;
        --sb-control-border-color: transparent;
        --sb-control-background: transparent;
        --sb-control-radius: 0;
      }
      
      /* Active tab: text stays the theme's text colour, the accent tints the
         surface (primary colour as text is 1:1 on iOS-light orange). */
      .macroFavoritesButton.active-tab {
        color: var(--primary-text-color);
      }

      .macroFavoritesButton + .macroFavoritesButton {
        border-left: 1px solid var(--divider-color);
      }
			.macroFavoritesButton:first-child {
        border-right: 1px solid var(--divider-color);
      }
			.mf-container {
        position: relative; 
        z-index: 2;
      }

			.macroFavorites {
        border: 1px solid var(--divider-color);
        border-radius: var(--sb-group-radius);
        overflow: hidden; 
        background: var(--ha-card-background, var(--card-background-color, var(--primary-background-color)));
        position: relative;
        z-index: 4;
      }

			.mf-overlay {
        position: absolute;
        top: 100%; 
        left: 0;
        right: 0;
        z-index: 1; /* Lowered: Sits behind the buttons, above the remote body */

        /* The drawer floats over the keys. Glass / iOS themes make the card
           background translucent (alpha 0.3-0.4), which is fine for the card
           over a wallpaper but lets the keys underneath show through the
           drawer. Stack the same surface twice (0.3 becomes ~0.51, 0.4
           ~0.64, an opaque colour stays pixel-identical) and blur what
           remains: more layers made the dark glass themes' drawer read as
           a black slab against their translucent card. */
        --sb-drawer-layer: linear-gradient(
          var(--ha-card-background, var(--card-background-color, var(--primary-background-color))),
          var(--ha-card-background, var(--card-background-color, var(--primary-background-color))));
        background: var(--sb-drawer-layer), var(--sb-drawer-layer);
        border: 1px solid var(--divider-color);
        border-top: none; 
        border-bottom-left-radius: var(--sb-group-radius);
        border-bottom-right-radius: var(--sb-group-radius);
        box-shadow: 0px 8px 16px rgba(0,0,0,0.25);
        
        transform-origin: top;
        transform: scaleY(0);
        opacity: 0;
        pointer-events: none;
        /* The blur lives on .open only (a closed drawer with a backdrop
           filter changes how the card's text rasterises); the delay keeps
           it through the closing fade. */
        transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s ease,
          -webkit-backdrop-filter 0s 0.25s, backdrop-filter 0s 0.25s;

        max-height: 350px;
        overflow-y: auto;
        padding: 12px;
        margin-top: -1px; /* Overlaps the bottom border of the button row for a seamless look */
      }


      .mf-container.drawer-up .mf-overlay {
        top: auto;
        bottom: 100%;

        border-top: 1px solid var(--divider-color);
        border-bottom: none;
        border-bottom-left-radius: 0;
        border-bottom-right-radius: 0;
        border-top-left-radius: var(--sb-group-radius);
        border-top-right-radius: var(--sb-group-radius);

        transform-origin: bottom;

        margin-top: 0;
        margin-bottom: -1px; /* Overlaps the top border of the button row for a seamless look */
        box-shadow: 0px -8px 16px rgba(0,0,0,0.25);
      }

			.mf-overlay.open {
        transform: scaleY(1);
        opacity: 1;
        pointer-events: auto;
        -webkit-backdrop-filter: blur(20px);
        backdrop-filter: blur(20px);
        transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s ease;
      }

      /* Device mode: power key sharing the commands strip row. The
         wrapper becomes the positioned ancestor (its .mf-container goes
         static), so the absolutely-positioned commands drawer overlay
         spans the FULL row, bar column plus power column. */
      .commands-row {
        position: relative;
        z-index: 2;
      }
      /* With the bar only 3/4 wide, the overlay's right shoulder sticks
         out past it under the power key. Round that exposed corner with
         the themed radius and restore the edge border there; the bar
         overlaps the left 3/4 of that border (the -1px seam margin), so
         the fused look under the bar is unchanged. */
      .commands-row--power .mf-overlay {
        border-top: 1px solid var(--divider-color);
        border-top-right-radius: var(--sb-group-radius);
      }
      .commands-row--power .drawer-up .mf-overlay {
        border-top-right-radius: var(--sb-group-radius);
        border-bottom: 1px solid var(--divider-color);
        border-bottom-right-radius: var(--sb-group-radius);
      }
      .commands-row--power {
        display: grid;
        grid-template-columns: 3fr 1fr;
        gap: 8px;
        align-items: stretch;
      }
      .commands-row--power .mf-container {
        position: static;
        min-width: 0;
      }
      .sb-power-key {
        color: var(--sb-power-key-color, var(--primary-color, #03a9f4));
      }
      .commands-row--power-only .sb-power-key {
        /* No sibling strip to stretch against: match the Commands bar
           height (tab height plus its 1px borders). */
        height: calc(var(--sb-tab-height) + 2px);
      }
      .sb-power-key--busy {
        animation: sb-power-busy 1s ease-in-out infinite;
      }
      @keyframes sb-power-busy {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.45; }
      }

      /* Commands-as-rows: the power key docks beside the pinned filter. */
      .inline-filter-row {
        display: grid;
        grid-template-columns: 3fr 1fr;
        gap: 8px;
        align-items: stretch;
        margin-bottom: 8px;
      }
      .inline-filter-row .sb-commands-filter {
        margin-bottom: 0;
      }

      .mf-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }

      /* Inline scrollable macros/favorites rows */
      .inline-drawer-row {
        padding: 12px;
        box-sizing: border-box;
      }
      .inline-drawer-row__scroller {
        /* --inline-row-visible-rows controls how many button rows are visible
           before content overflows and becomes scrollable. */
        --inline-row-btn-h: 50px;
        --inline-row-gap: 8px;
        --inline-row-visible-rows: 2;
        max-height: calc(
          var(--inline-row-btn-h) * var(--inline-row-visible-rows)
          + var(--inline-row-gap) * (var(--inline-row-visible-rows) - 1)
        );
        overflow-y: auto;
        overflow-x: hidden;
        -webkit-overflow-scrolling: touch;
      }
      .inline-drawer-row__grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      .inline-drawer-row__empty {
        text-align: center;
        opacity: 0.6;
        font-size: 13px;
        padding: 8px 0;
      }

      /* Drawer buttons (Macros/Favorites). They sit on the drawer panel,
         which is the card surface, so with flat keys an ha-card at the card
         colour would only be separated by its border, and iOS / Material
         You / glass themes set --ha-card-border-width to 0: the buttons
         vanished into the panel. Raise them unconditionally with the
         key-style tint and floored border (the key_style rules above
         re-point the same tokens for tinted / elevated / glossy). */
      .drawer-btn {
        --ha-card-background: var(--sb-key-surface);
        --ha-card-border-color: var(--sb-key-border);
        --ha-card-border-width: 1px;
        height: 50px !important;
        font-size: 13px !important;
        border-radius: var(--sb-group-radius) !important;
        cursor: pointer;
        position: relative;
        overflow: hidden;
        -webkit-tap-highlight-color: transparent;
      }
      /* Same colour language as the keys: names and icons both take the
         icon accent (sb-key-button's label rule is the counterpart). */
      .drawer-btn .name,
      .drawer-btn__icon {
        color: var(--sb-key-label-color, var(--primary-color));
      }
      /* A name that wraps to a second line inherited the page's ~1.5
         line-height; tighten it so two lines still sit as one label. */
      .drawer-btn .name {
        line-height: 1.15;
      }

      /* Hover/press overlay  */
      .drawer-btn::before {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: inherit;
        background: var(--sb-overlay-hover, color-mix(in srgb, var(--primary-text-color) 10%, transparent));
        opacity: 0;
        transition: opacity 120ms ease;
        pointer-events: none;
      }

      .drawer-btn:hover::before {
        opacity: 1;
      }

      .drawer-btn:active::before {
        opacity: 1;
        background: var(--sb-overlay-press, color-mix(in srgb, var(--primary-text-color) 18%, transparent));
      }

      .drawer-btn:focus-visible {
        outline: 2px solid color-mix(in srgb, var(--primary-color) 55%, transparent);
        outline-offset: 2px;
      }

      .drawer-btn__inner {
        height: 100%;
        width: 100%;
        box-sizing: border-box;
        position: relative;
        z-index: 1;
      }

      /* Matches default hui-button-card "button" look: centered icon + name */
      .drawer-btn__inner--stack {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        text-align: center;
        gap: 2px;
        padding: 4px;
      }

      /* Custom favorites: row layout with ellipsis */
      .drawer-btn__inner--row {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: flex-start;
        padding: 0 12px;
        gap: 10px;
      }

      .drawer-btn--custom .drawer-btn__icon {
        --mdc-icon-size: 18px;
        width: 15% !important;
        flex: 0 0 15%;
      }

      .drawer-btn--custom .name {
        margin: 0 !important;
        text-align: start !important;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      /* Favorites device name band (show_favorite_device_names): a narrow
         strip along the top edge, clipped by the card's radius; the content
         below recentres in the remaining height. */
      .drawer-btn {
        --sb-device-band-h: 14px;
      }
      .drawer-btn__device {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        height: var(--sb-device-band-h);
        padding: 0 6px;
        box-sizing: border-box;
        background: color-mix(in srgb, var(--sb-key-label-color, var(--primary-color)) 16%, transparent);
        color: color-mix(in srgb, var(--primary-text-color) 80%, transparent);
        font-size: 9px;
        font-weight: 500;
        line-height: var(--sb-device-band-h);
        letter-spacing: 0.02em;
        text-align: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        pointer-events: none;
      }
      .drawer-btn--custom .drawer-btn__device {
        padding: 0 12px;
        text-align: start;
      }
      .drawer-btn--banded .drawer-btn__inner--stack {
        padding-top: calc(var(--sb-device-band-h) + 2px);
      }
      .drawer-btn--banded .drawer-btn__inner--row {
        padding-top: var(--sb-device-band-h);
      }


      /* Active state for buttons */
      .macroFavoritesButton.active-tab {
        background: color-mix(in srgb, var(--primary-color) 14%, transparent);
        color: var(--primary-text-color);
      }

      /* D-pad cluster */
      .dpad {
        padding: 12px;
        position: relative;
        perspective: 900px;
      }
      .dpad-face--keys {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        grid-template-areas:
          ". up ."
          "left ok right"
          ". down .";
        gap: 10px;
        align-items: center;
        justify-items: stretch;
      }
      .dpad .area-up { grid-area: up; }
      .dpad .area-left { grid-area: left; }
      .dpad .area-ok { grid-area: ok; }
      .dpad .area-right { grid-area: right; }
      .dpad .area-down { grid-area: down; }

      /* Number pad face (docs/internal/numpad-plan.md). The keys face stays
         in flow and sets the group's height; the keypad face is laid over
         it inside the same padding, twelve square keys in four rows, so the
         rows below never move (Q1). The small round toggle in the dead
         corner flips; a tap anywhere outside the group flips back (the
         card's outside-close handler). */
      .dpad-face {
        backface-visibility: hidden;
        transition:
          transform 320ms ease,
          opacity 200ms ease;
      }
      .dpad-face--numpad {
        position: absolute;
        inset: 12px;
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        grid-template-rows: repeat(4, minmax(0, 1fr));
        gap: 6px 10px;
        align-items: stretch;
        justify-items: center;
        transform: rotateX(-180deg);
        opacity: 0;
        --sb-key-font-size: clamp(11px, 5.5cqw, 40px);
      }
      .dpad-face--numpad .key {
        width: auto;
        height: 100%;
      }
      .dpad--numpad-open .dpad-face--keys {
        transform: rotateX(180deg);
        opacity: 0;
      }
      .dpad--numpad-open .dpad-face--numpad {
        transform: rotateX(0);
        opacity: 1;
      }
      /* The button is the hit box: the visible ring is drawn 8px inside
         it, so a finger that lands a little off the circle (the corner is
         dead space anyway) still opens the pad. The ring sits 10px from
         the frame, as before. */
      .dpad-numpad-toggle {
        position: absolute;
        right: 2px;
        bottom: 2px;
        box-sizing: content-box;
        width: clamp(26px, 7cqw, 34px);
        height: clamp(26px, 7cqw, 34px);
        margin: 0;
        padding: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        border: 0;
        background: transparent;
        color: var(--sb-key-label-color, var(--primary-color));
        opacity: 0.45;
        cursor: pointer;
        --mdc-icon-size: 16px;
        font-size: 16px;
        line-height: 1;
        -webkit-tap-highlight-color: transparent;
        transition: opacity 200ms ease;
      }
      .dpad-numpad-toggle::before {
        content: "";
        position: absolute;
        inset: 8px;
        border-radius: 50%;
        border: 1px solid currentColor;
        pointer-events: none;
      }
      .dpad-numpad-toggle:hover,
      .dpad-numpad-toggle:focus-visible {
        opacity: 0.85;
        outline: none;
      }
      .dpad--numpad-open .dpad-numpad-toggle {
        opacity: 0;
        pointer-events: none;
      }
      /* Touchpad face (sidebar/sidebar-touchpad.ts): the whole D-pad group is
         the pad, edge to edge, on the group's own surface and border; the
         toggles sit on top of it in the corners. The keys face stays in flow,
         invisible, to keep the height, so the rows below never move. Swapped
         in place by the bottom-left toggle; the keypad still flips over it. */
      .dpad-face--touch {
        position: absolute;
        inset: 0;
        border-radius: inherit;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
      }
      .dpad--touch .dpad-face--keys {
        opacity: 0;
        visibility: hidden;
      }
      .dpad--touch .dpad-face--touch {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
      }
      .dpad--touch.dpad--numpad-open .dpad-face--touch {
        transform: rotateX(180deg);
        opacity: 0;
      }
      .dpad-touchpad {
        position: absolute;
        inset: 0;
        overflow: hidden;
        border-radius: inherit;
        color: var(--sb-key-label-color, var(--primary-color));
        cursor: pointer;
        outline: none;
        /* Every gesture on the pad is the card's: no scroll, zoom, selection,
           callout or tap highlight (a phone's WebView paints that over the
           whole box). */
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
        -webkit-tap-highlight-color: transparent;
      }
      .dpad-touchpad::before {
        content: "";
        position: absolute;
        inset: 0;
        background: var(--sb-overlay-press, color-mix(in srgb, var(--primary-text-color, #000) 18%, transparent));
        opacity: 0;
        transition: opacity 120ms ease;
        pointer-events: none;
      }
      .dpad-touchpad.pressed::before {
        opacity: 0.5;
      }
      .dpad-touchpad:focus-visible {
        outline: 2px solid color-mix(in srgb, var(--primary-color, #03a9f4) 55%, transparent);
        outline-offset: -2px;
      }
      /* Nothing to send (powered off, nothing bound, the card busy): dimmed and
         as dead as the D-pad's disabled keys, no press and no pointer cursor. */
      .dpad-touchpad.off {
        opacity: 0.45;
        pointer-events: none;
        cursor: default;
      }
      /* A bound direction's caret stays quieter than a D-pad arrow (the pad is
         one surface, not four keys) but well clear of an unbound one: at 0.35
         a bound caret read as a disabled key. */
      .tp-hint {
        position: absolute;
        display: grid;
        opacity: 0.55;
        pointer-events: none;
        --mdc-icon-size: clamp(20px, 6cqw, 30px);
        transition: opacity 160ms ease, translate 160ms ease;
      }
      .tp-hint--up { left: 50%; top: 14px; translate: -50% 0; }
      .tp-hint--down { left: 50%; bottom: 14px; translate: -50% 0; }
      .tp-hint--left { top: 50%; left: 16px; translate: 0 -50%; }
      .tp-hint--right { top: 50%; right: 16px; translate: 0 -50%; }
      .tp-hint.off { opacity: 0.22; }
      .dpad-touchpad[data-dir="up"] .tp-hint--up { opacity: 0.95; translate: -50% -3px; }
      .dpad-touchpad[data-dir="down"] .tp-hint--down { opacity: 0.95; translate: -50% 3px; }
      .dpad-touchpad[data-dir="left"] .tp-hint--left { opacity: 0.95; translate: -3px -50%; }
      .dpad-touchpad[data-dir="right"] .tp-hint--right { opacity: 0.95; translate: 3px -50%; }
      /* OK: the D-pad's language-neutral circle, as a ring "tap here". */
      .tp-ok {
        position: absolute;
        left: 50%;
        top: 50%;
        width: clamp(18px, 6cqw, 28px);
        height: clamp(18px, 6cqw, 28px);
        translate: -50% -50%;
        border-radius: 50%;
        border: 2px solid currentColor;
        opacity: 0.45;
        pointer-events: none;
      }
      .tp-ok.off { opacity: 0.15; }
      /* A step's mark: an arc that travels from the centre towards the swipe's
         edge; a tap's mark: a ring from the fingertip. */
      .tp-wave {
        position: absolute;
        border-radius: 50%;
        border: 2px solid transparent;
        border-top-color: var(--primary-color);
        pointer-events: none;
        opacity: 0;
        --sb-wave-rot: 0deg;
        animation: tp-wave 520ms cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
      }
      .tp-wave[data-dir="right"] { --sb-wave-rot: 90deg; }
      .tp-wave[data-dir="down"] { --sb-wave-rot: 180deg; }
      .tp-wave[data-dir="left"] { --sb-wave-rot: 270deg; }
      .tp-wave.err { border-top-color: var(--error-color, #db4437); }
      @keyframes tp-wave {
        from { transform: rotate(var(--sb-wave-rot)) translateY(0) scale(0.5); opacity: 0.75; }
        to { transform: rotate(var(--sb-wave-rot)) translateY(calc(-1 * var(--sb-wave-travel, 40px))) scale(1); opacity: 0; }
      }
      .tp-ring {
        position: absolute;
        width: 60px;
        height: 60px;
        border-radius: 50%;
        border: 2px solid var(--primary-color);
        pointer-events: none;
        animation: tp-ring 520ms cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
      }
      @keyframes tp-ring {
        from { transform: scale(0.55); opacity: 0.55; }
        to { transform: scale(1.9); opacity: 0; }
      }
      /* The touchpad toggle: the number pad toggle's twin, in the bottom-left
         dead corner. Its icon shows the face it switches to. */
      .dpad-touch-toggle {
        position: absolute;
        left: 2px;
        bottom: 2px;
        z-index: 2;
        box-sizing: content-box;
        width: clamp(26px, 7cqw, 34px);
        height: clamp(26px, 7cqw, 34px);
        margin: 0;
        padding: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        border: 0;
        background: transparent;
        color: var(--sb-key-label-color, var(--primary-color));
        opacity: 0.45;
        cursor: pointer;
        --mdc-icon-size: 16px;
        font-size: 16px;
        line-height: 1;
        -webkit-tap-highlight-color: transparent;
        transition: opacity 200ms ease;
      }
      .dpad-touch-toggle::before {
        content: "";
        position: absolute;
        inset: 8px;
        border-radius: 50%;
        border: 1px solid currentColor;
        pointer-events: none;
      }
      .dpad-touch-toggle:hover,
      .dpad-touch-toggle:focus-visible {
        opacity: 0.85;
        outline: none;
      }
      .dpad--numpad-open .dpad-touch-toggle {
        opacity: 0;
        pointer-events: none;
      }
      /* Over the touchpad both toggles sit on the pad's corners: keep them above it. */
      .dpad--touch .dpad-numpad-toggle {
        z-index: 2;
      }

      /* D-pad off, number pad on: the keypad is the group. */
      .dpad--numpad-only {
        perspective: none;
      }
      .dpad--numpad-only .dpad-face--numpad {
        position: static;
        inset: auto;
        transform: none;
        opacity: 1;
        gap: 10px;
        align-items: center;
        justify-items: stretch;
        --sb-key-font-size: clamp(11px, 7cqw, 50px);
      }
      .dpad--numpad-only .dpad-face--numpad .key {
        width: 100%;
        height: auto;
      }
      @media (prefers-reduced-motion: reduce) {
        .dpad-face,
        .dpad-numpad-toggle,
        .dpad-touch-toggle,
        .tp-hint {
          transition: none;
        }
        .tp-wave,
        .tp-ring {
          animation-duration: 1ms;
        }
      }

      /* The UI follows the locale direction, but these are spatial controls:
         changing language must never swap the physical Left/Right keys or the
         fixed rows of buttons on the remote. */
      :host([dir="rtl"]) .dpad,
      :host([dir="rtl"]) .row3,
      :host([dir="rtl"]) .mid,
      :host([dir="rtl"]) .media,
      :host([dir="rtl"]) .colors,
      :host([dir="rtl"]) .abc {
        direction: ltr;
      }

      /* Back / Home / Menu row */
      .row3 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
      }

      /* Mid: Volume/Channel layout variations */
      .mid {
        padding: 12px;
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        align-items: stretch;
      }
      .mid--dual {
        grid-template-rows: repeat(2, minmax(0, 1fr));
        grid-template-areas:
          "volup mute chup"
          "voldn mute chdn";
      }
      .mid--dual.mid--x2 {
        grid-template-areas:
          "volup guide chup"
          "voldn mute chdn";
      }
      .mid--volume {
        grid-template-rows: 1fr;
        grid-template-areas: "mute voldn volup";
      }
      .mid--channel.mid--x2 {
        grid-template-rows: 1fr;
        grid-template-areas: "guide chdn chup";
      }
      .mid--channel.mid--x1 {
        grid-template-rows: 1fr;
        grid-template-areas: "chdn . chup";
      }
      .mid-btn-volup { grid-area: volup; }
      .mid-btn-voldn { grid-area: voldn; }
      .mid-btn-mute { grid-area: mute; align-self: center; }
      .mid-btn-guide { grid-area: guide; }
      .mid-btn-chup { grid-area: chup; }
      .mid-btn-chdn { grid-area: chdn; }

      /* Media: X1 is 1 row; X2 is 2 rows */
      .media {
        padding: 12px;
        display: grid;
        gap: 10px;
        align-items: stretch;
      }
      .media--play,
      .media--dvr,
      .media--both.media--x1,
      .media--both.media--x2 {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
      .media--play {
        grid-template-areas: "rew play fwd";
      }
      .media--play.media--x1 {
        grid-template-areas: "rew pause fwd";
      }
      .media--dvr {
        grid-template-areas: "dvr pause exit";
      }
      .media--both.media--x1 {
        grid-template-areas: "rew pause fwd";
      }
      .media--both.media--x2 {
        grid-template-areas:
          "rew play fwd"
          "dvr pause exit";
      }
      .media .area-rew   { grid-area: rew; }
      .media .area-play  { grid-area: play; }
      .media .area-fwd   { grid-area: fwd; }
      .media .area-dvr   { grid-area: dvr; }
      .media .area-pause { grid-area: pause; }
      .media .area-exit  { grid-area: exit; }

      /* Colors + ABC blocks */
      .colors, .abc {
        padding: 12px;
        display: grid;
        gap: 10px;
      }
      .colorsGrid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
      .abcGrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }

      /* Key wrapper for disabled styling */
      .key.disabled,
      .macroFavoritesButton.disabled {
        opacity: 0.35;
        pointer-events: none;
        filter: grayscale(0.2);
      }

      /* Shortcuts row (device mode): unconfigured slots keep their grid
         cell. Live mode hides them entirely; the edit preview shows a
         ghost outline so the row's position visualizes before any slot
         is configured. */
      .shortcut-spacer {
        visibility: hidden;
      }
      .shortcut-ghost {
        border: 1px dashed var(--divider-color);
        border-radius: var(--sb-group-radius, var(--ha-card-border-radius, 18px));
        opacity: 0.5;
      }

      /* sizing */

/* Allow grid children to shrink (prevents overflow on mobile / narrow cards) */
.key {
  min-width: 0;
  position: relative;
  width: 100%;
  --mdc-typography-button-font-size: var(--sb-key-font-size);
  --paper-font-body1_-_font-size: var(--sb-key-font-size);
  --sb-control-font-size: var(--sb-key-font-size);
}

/* --- Square remote keys (scalable) --- */
.key:not(.key--color) {
  aspect-ratio: 1 / 1;
}

/* Re-introduce relative sizing (scales with card width) */
.key--small  { transform: scale(0.82); transform-origin: center; }
.key--normal { transform: scale(0.92); transform-origin: center; }
.key--big    { transform: scale(1.00); transform-origin: center; }
.okKey       { transform: scale(1.06); transform-origin: center; }

/* Keep color keys as strips (not square) */
.key--color {
  aspect-ratio: 3 / 1;
  min-height: var(--sb-color-key-min-height);
  transform: none;
}
/* Color keys are native pill controls. */
      .key--color {
        --sb-control-radius: 999px;
        --sb-control-background: var(--sb-color);
      }

      /* Status notice (remote unavailable, no activities, device keymap
         missing / failed): an in-flow row at the top of the layout, styled
         like HA's ha-alert so it reads on any theme. The surface is the
         card background with a 12% accent tint and the text is the theme's
         primary text colour, i.e. exactly the contrast the theme already
         guarantees for the card's own text. It used to be a 12px,
         background-less absolute overlay sitting on the activity selector,
         which was unreadable on most themes and clipped on narrow cards. */
      .sb-notice {
        --sb-notice-accent: var(--warning-color, #ffa600);
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 10px 12px;
        border-radius: min(12px, var(--sb-group-radius));
        border-inline-start: 4px solid var(--sb-notice-accent);
        background: color-mix(in srgb, var(--sb-notice-accent) 12%, var(--ha-card-background, var(--card-background-color, var(--primary-background-color))));
        color: var(--primary-text-color);
        font-size: clamp(13px, 3.6cqw, 15px);
        line-height: 1.4;
        text-align: start;
        overflow-wrap: anywhere;
      }
      .sb-notice--error {
        --sb-notice-accent: var(--error-color, #db4437);
      }
      .sb-notice ha-icon {
        flex: none;
        margin-top: 1px;
        color: var(--sb-notice-accent);
        /* Real ha-icon sizes itself from --mdc-icon-size; the harness stub
           from font-size. Both land on 20px. */
        font-size: 20px;
        --mdc-icon-size: 20px;
      }
      .sb-notice__text {
        flex: 1 1 auto;
        min-width: 0;
      }

      .sb-modal {
        position: fixed;
        inset: 0;
        display: none;
        align-items: center;
        justify-content: center;
        background: rgba(0, 0, 0, 0.45);
        z-index: 999;
      }

      .sb-modal.open {
        display: flex;
      }

      .sb-modal__dialog {
        width: min(420px, 90vw);
        background: var(--sb-dialog-surface, var(--ha-dialog-surface-background, var(--mdc-theme-surface, var(--card-background-color, var(--primary-background-color, #fff)))));
        -webkit-backdrop-filter: var(--sb-dialog-backdrop-filter, none);
        backdrop-filter: var(--sb-dialog-backdrop-filter, none);
        color: var(--primary-text-color);
        border-radius: 16px;
        border: 1px solid var(--divider-color);
        padding: 16px;
        display: grid;
        gap: 12px;
        box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35);
      }

      .sb-modal__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }

      .sb-modal__title {
        font-weight: 600;
        font-size: 14px;
      }

      .sb-modal__close {
        border: none;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font-size: 18px;
        line-height: 1;
      }

      .sb-modal__text {
        font-size: 13px;
        opacity: 0.85;
      }

      .sb-modal__optout {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        opacity: 0.85;
      }

      .sb-modal__actions {
        display: grid;
        gap: 8px;
      }

      .sb-modal__link {
        font-size: 12px;
        color: var(--primary-color, #03a9f4);
        text-decoration: underline;
      }
    `;
var REMOTE_CARD_EDITOR_CSS = `
          .sb-exp { border: 1px solid var(--divider-color); border-radius: 12px; overflow: visible; }
          .sb-exp-hdr { width: 100%; display:flex; align-items:center; justify-content:space-between; gap: 10px; padding: 12px; background: var(--ha-card-background, transparent); border: 0; cursor: pointer; transition: background-color 120ms ease; }
          .sb-exp-hdr-left { display:flex; align-items:center; gap: 10px; min-width: 0; }
          .sb-exp-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .sb-exp-body { padding: 8px 12px 12px 12px; }
          .sb-exp-collapsed .sb-exp-body { display: none; }
          .sb-exp:not(.sb-exp-collapsed) > .sb-exp-hdr { background: var(--secondary-background-color, var(--ha-card-background, var(--card-background-color))); border-radius: 12px 12px 0 0; }
                    
          .sb-layout-card { border: 1px solid var(--divider-color); border-radius: 12px; padding: 10px; }
          .sb-layout-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 0; }
          .sb-layout-row-order { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; align-items: center; gap: 10px; }
          /* The X2's D-pad row: Direction pad and Number pad, Touchpad on a
             second line under the Direction pad (the move controls stay on
             the first). */
          .sb-layout-row-order--three { row-gap: 8px; }
          .sb-layout-row-order--three > .sb-layout-cell-below { grid-column: 1; grid-row: 2; min-width: 0; }
          /* The two "Default ... layout" entries act as section heads in the
             layout selector: a tinted background plus a colored bottom
             border split the list into its activity and device sections.
             The items are our own slotted children of ha-select, so this
             document-level background overrides the component's :host hover
             style \u2014 define hover/selected explicitly to keep them alive. */
          .sb-option-default {
            background: rgba(var(--rgb-primary-color, 3, 169, 244), 0.06);
            background: color-mix(in srgb, var(--primary-color) 6%, transparent);
            border-bottom: 2px solid rgba(var(--rgb-primary-color, 3, 169, 244), 0.45);
            border-bottom: 2px solid color-mix(in srgb, var(--primary-color) 45%, transparent);
          }
          .sb-option-default:hover {
            background: rgba(var(--rgb-primary-color, 3, 169, 244), 0.14);
            background: color-mix(in srgb, var(--primary-color) 14%, transparent);
          }
          .sb-option-default[selected],
          .sb-option-default[activated] {
            background: rgba(var(--rgb-primary-color, 3, 169, 244), 0.18);
            background: color-mix(in srgb, var(--primary-color) 18%, transparent);
          }
          .sb-layout-row + .sb-layout-row { border-top: 1px solid var(--divider-color); }
          .sb-layout-actions { display: inline-flex; align-items:center; gap: 10px; }
          .sb-layout-actions-full { flex: 1; }
          .sb-layout-actions-full ha-select { width: 100%; }
          .sb-layout-note { font-size: 12px; opacity: 0.7; text-align: end; padding: 2px 0 6px; }
          .sb-icon-btn { width: 32px; height: 32px; border-radius: 10px; border: 1px solid var(--divider-color); background: var(--ha-card-background, transparent); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; padding: 0; }
          .sb-icon-btn[disabled] { opacity: 0.4; cursor: default; }
          .sb-layout-footer { margin-top: 10px; display:flex; justify-content:flex-end; }
          .sb-reset-btn { border: 1px solid var(--divider-color); border-radius: 10px; padding: 6px 10px; background: transparent; cursor:pointer; }
          .sb-switch { display:flex; align-items:center; }
          .sb-styling-wrap { padding: 0 0 12px 0; }
          .sb-layout-switch-item { display:flex; align-items:center; gap:8px; min-width: 0; }
          .sb-layout-switch-item.is-disabled { opacity: 0.45; pointer-events: none; }
          .sb-layout-switch-item-empty { visibility: hidden; }
          .sb-layout-switch-label { font-size: 13px; opacity: 0.9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          /* Row options ("..." beside the drag handle): the panel drops out
             inside the row, spanning its grid, like the Shortcuts slot
             panel, so ha-sortable drags it along. While any row has one, every
             row reserves the button's slot so the switch columns stay aligned. */
          .sb-row-tail { display: flex; align-items: center; gap: 6px; justify-self: end; }
          .sb-row-menu-spacer { width: 32px; height: 32px; flex: 0 0 auto; }
          .sb-row-menu-btn { color: var(--secondary-text-color); }
          .sb-row-menu-btn ha-icon { --mdc-icon-size: 20px; }
          .sb-row-menu-btn.is-open { border-color: var(--primary-color); color: var(--primary-color); box-shadow: 0 0 0 1px var(--primary-color) inset; }
          .sb-row-menu-panel { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 10px; margin: 2px 0 4px; border: 1px solid var(--divider-color); border-radius: 10px; padding: 10px 12px; background: rgba(var(--rgb-primary-text-color, 0, 0, 0), 0.04); background: color-mix(in srgb, var(--primary-text-color) 4%, transparent); }
          /* These labels explain the switch next to them \u2014 translations can be long, so wrap instead of ellipsing. */
          .sb-row-menu-panel .sb-layout-switch-label { white-space: normal; overflow: visible; text-overflow: clip; }
          .sb-mf-rows-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; background: rgba(var(--rgb-primary-text-color, 0, 0, 0), 0.04); background: color-mix(in srgb, var(--primary-text-color) 4%, transparent); border: 1px solid var(--divider-color); border-radius: 10px; padding: 8px 12px; margin: 8px 0; }
          /* This label explains the switch next to it \u2014 translations can be long, so wrap instead of ellipsing. */
          .sb-mf-rows-row .sb-layout-switch-label { white-space: normal; overflow: visible; text-overflow: clip; }
          .sb-mf-rows-row + .sb-layout-row { border-top: 0; }
          .sb-mf-rows-stepper-item { gap: 10px; justify-self: end; }
          .sb-mf-rows-stepper-item.is-disabled { opacity: 0.45; pointer-events: none; }
          .sb-rows-stepper { display: inline-flex; align-items: center; gap: 6px; }
          .sb-rows-stepper .sb-icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }
          .sb-rows-value { min-width: 24px; text-align: center; font-variant-numeric: tabular-nums; font-size: 14px; font-weight: 600; }
          .sb-move-wrap { display:flex; flex-direction:row; align-items:center; gap:6px; justify-self: end; }
          .sb-drag-handle { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; justify-self: end; color: var(--secondary-text-color); cursor: grab; touch-action: none; }
          .sb-drag-handle:active { cursor: grabbing; }
          .sb-drag-handle:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; border-radius: 8px; }
          .sb-drag-handle ha-icon { --mdc-icon-size: 20px; }
          /* Shortcuts slot editing on the group-order row: the three mini
             slot buttons fill the row's second cell; the open slot's panel
             drops out inside the row, spanning its grid (never a popover \u2014
             the panel's icon picker and command select open popup menus of
             their own, and nested popups fight outside-click detection).
             The caret rides on the open slot, so it stays anchored to the
             button that opened the panel. */
          .sb-shortcut-strip { display: inline-flex; gap: 8px; min-width: 0; }
          .sb-shortcut-slot { position: relative; width: 40px; height: 30px; border: 1px dashed var(--secondary-text-color, var(--divider-color)); border-radius: 8px; background: rgba(var(--rgb-primary-text-color, 0, 0, 0), 0.05); background: color-mix(in srgb, var(--primary-text-color) 5%, transparent); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; padding: 0; color: var(--primary-color); flex: 0 1 auto; min-width: 26px; }
          .sb-shortcut-slot.is-configured { background: var(--ha-card-background, transparent); }
          .sb-shortcut-slot ha-icon { --mdc-icon-size: 18px; }
          .sb-shortcut-slot.is-configured { border-style: solid; }
          .sb-shortcut-slot.is-open { border-color: var(--primary-color); box-shadow: 0 0 0 1px var(--primary-color) inset; }
          .sb-shortcut-slot.is-open::after { content: ""; position: absolute; top: 100%; left: 50%; transform: translateX(-50%); border: 5px solid transparent; border-top-color: var(--primary-color); pointer-events: none; }
          .sb-shortcut-panel { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 10px; margin: 2px 0 4px; border: 1px solid var(--divider-color); border-radius: 10px; padding: 10px 12px; background: rgba(var(--rgb-primary-text-color, 0, 0, 0), 0.04); background: color-mix(in srgb, var(--primary-text-color) 4%, transparent); }
          .sb-shortcut-panel ha-form { display: block; }
          .sb-shortcut-panel-footer { display: flex; justify-content: flex-end; }
          .sb-shortcut-note { font-size: 12px; color: var(--secondary-text-color); line-height: 1.35; }
          .sb-layout-row-order.sortable-ghost { opacity: 0.35; }
          .sb-layout-row-order.sortable-chosen { background: rgba(var(--rgb-primary-color, 3, 169, 244), 0.06); background: color-mix(in srgb, var(--primary-color) 6%, transparent); }
          /* General Options rows: label + description with the switch at the
             end; a row's sub-controls (ha-form) sit below, indented to the
             label column. Rows are separated by the divider line. */
          .sb-opt-list { display: flex; flex-direction: column; }
          .sb-opt-row { padding: 8px 0; }
          .sb-opt-row + .sb-opt-row { border-top: 1px solid var(--divider-color); }
          .sb-opt-head { display:flex; align-items:flex-start; justify-content:space-between; gap: 12px; }
          .sb-opt-main { display:flex; flex-direction:column; gap: 4px; flex: 1; min-width: 0; }
          .sb-opt-label-wrap { display:flex; align-items:center; gap: 6px; font-size: 14px; font-weight: 600; cursor: pointer; }
          .sb-opt-label { line-height: 1.2; }
          .sb-opt-desc { font-size: 13px; color: var(--secondary-text-color); line-height: 1.3; }
          .sb-opt-link { color: var(--secondary-text-color); display:flex; align-items:center; justify-content:center; text-decoration:none; opacity: 0.85; }
          .sb-opt-link:hover { color: var(--primary-color); opacity: 1; }
          .sb-opt-link ha-icon { --mdc-icon-size: 16px; }
          .sb-opt-row--form ha-form { display: block; }
          .sb-opt-sub { padding: 10px 0 2px; }
          .sb-opt-sub ha-form { display: block; }
          /* Sub-option label + checkbox list (long press buttons): the label
             sits in the row's label column at description size, the
             checkboxes are indented beneath it. The checkbox labels take
             their size from HA's component vars, not from inherited
             font-size: web-awesome ha-checkbox reads --wa-font-size-m (HA
             2026.x), the older MDC ha-formfield reads the typography var,
             so pin all of them to the description size. */
          .sb-opt-sub-label { font-size: 13px; font-weight: 500; line-height: 1.3; }
          .sb-opt-sub--list ha-form {
            padding-inline-start: 12px;
            font-size: 13px;
            --wa-font-size-m: 13px;
            --mdc-typography-body2-font-size: 13px;
            --mdc-typography-body2-line-height: 1.3;
            --ha-font-size-m: 13px;
          }
          @media (max-width: 760px) {
          }
          @media (max-width: 700px) {
          }
        `;

// remote-card/src/remote-card-shared.ts
var CARD_NAME = "Sofabaton Virtual Remote";
var CARD_VERSION = "0.3.1";
var KEY_CAPTURE_HELP_URL = "https://github.com/m3tac0de/sofabaton-virtual-remote/blob/main/docs/keycapture.md";
var LOG_ONCE_KEY = `__${CARD_NAME}_logged__`;
var AUTOMATION_ASSIST_SESSION_KEY = "__sofabatonAutomationAssistSession__";
var PREVIEW_ACTIVITY_CACHE_KEY = "__sofabatonPreviewActivityCache__";
var TYPE = "sofabaton-virtual-remote";
var EDITOR = "sofabaton-virtual-remote-editor";
var previewCache = () => {
  if (typeof window === "undefined") return null;
  const cache = window[PREVIEW_ACTIVITY_CACHE_KEY];
  return cache && typeof cache === "object" ? cache : null;
};
var readPreviewActivity = (entityId) => {
  if (!entityId) return null;
  const cache = previewCache();
  if (!cache) return null;
  return cache[String(entityId)] ?? null;
};
var writePreviewActivity = (entityId, value) => {
  if (!entityId || typeof window === "undefined") return;
  const cache = previewCache() ?? {};
  cache[String(entityId)] = value == null ? "" : String(value);
  window[PREVIEW_ACTIVITY_CACHE_KEY] = cache;
};
function logPillsOnce() {
  const win2 = window;
  if (win2[LOG_ONCE_KEY]) return;
  win2[LOG_ONCE_KEY] = true;
  const base = "padding:2px 10px;border-radius:999px;font-weight:700;font-size:12px;line-height:18px;";
  const red = base + "background:#ef4444;color:#fff;";
  const green = base + "background:#22c55e;color:#062b12;";
  const yellow = base + "background:#facc15;color:#111827;";
  const blue = base + "background:#3b82f6;color:#fff;";
  const gap = "color:transparent;";
  console.log(
    `%cSofabaton%c %c Virtual %c %c  Remote  %c %c   ${CARD_VERSION}   `,
    red,
    gap,
    green,
    gap,
    yellow,
    gap,
    blue
  );
}
function stableJsonSignature(value) {
  if (value == null) return "";
  try {
    return JSON.stringify(value);
  } catch (_err) {
    return String(value);
  }
}

// remote-card/src/remote-card-long-press.ts
var LONG_PRESS_GROUPS = ["volume", "channel", "dpad"];
var LONG_PRESS_GROUP_FOR_KEY = {
  volup: "volume",
  voldn: "volume",
  chup: "channel",
  chdn: "channel",
  up: "dpad",
  down: "dpad",
  left: "dpad",
  right: "dpad"
};
function longPressBlock(config) {
  const block = config?.hold_repeat;
  return block && typeof block === "object" ? block : {};
}
function longPressSettings(config) {
  const block = longPressBlock(config);
  const enabled = block.enabled === true;
  return {
    enabled,
    volume: enabled && block.volume !== false,
    channel: enabled && block.channel !== false,
    dpad: enabled && block.dpad !== false
  };
}
function longPressGroupForKey(key) {
  return LONG_PRESS_GROUP_FOR_KEY[String(key ?? "")] ?? null;
}
function longPressEnabledForKey(config, key) {
  const group = longPressGroupForKey(key);
  if (!group) return false;
  return longPressSettings(config)[group];
}
function longPressSelectedGroups(config) {
  const settings = longPressSettings(config);
  return LONG_PRESS_GROUPS.filter((group) => settings[group]);
}
function longPressEnabledPatch(enabled) {
  return enabled ? { enabled: true } : void 0;
}
function longPressGroupsPatch(current, selected) {
  const wanted = new Set(
    (Array.isArray(selected) ? selected : []).map((value) => String(value)).filter(
      (value) => LONG_PRESS_GROUPS.includes(value)
    )
  );
  const next = { ...current, enabled: true };
  for (const group of LONG_PRESS_GROUPS) {
    if (wanted.has(group)) {
      delete next[group];
    } else {
      next[group] = false;
    }
  }
  return next;
}
function hubLongPressBinding(attributes, scopeId, buttonId) {
  if (scopeId == null || buttonId == null) return null;
  const scope = Number(scopeId);
  const button = Number(buttonId);
  if (!Number.isFinite(scope) || !Number.isFinite(button)) return null;
  const map = attributes?.long_press_keys;
  if (!map || typeof map !== "object") return null;
  const page = map[String(scope)];
  if (!page || typeof page !== "object" || Array.isArray(page)) return null;
  const raw = page[String(button)];
  if (!raw || typeof raw !== "object") return null;
  const device = Number(raw.device_id);
  const command = Number(raw.command_id);
  if (!Number.isFinite(device) || device < 1) return null;
  if (!Number.isFinite(command) || command < 1) return null;
  return { device_id: device, command_id: command };
}

// remote-card/src/editor-sections/expander.ts
function renderEditorExpander(params) {
  const toggle = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    params.onToggle();
  };
  return b2`
    <div class="sb-exp${params.expanded ? "" : " sb-exp-collapsed"}">
      <button
        type="button"
        class="sb-exp-hdr"
        aria-expanded=${String(params.expanded)}
        @click=${toggle}
      >
        <div class="sb-exp-hdr-left">
          <ha-icon icon=${params.icon}></ha-icon>
          <div class="sb-exp-title">${params.title}</div>
        </div>
        <ha-icon
          class="sb-exp-chevron"
          icon=${params.expanded ? "mdi:chevron-up" : "mdi:chevron-down"}
        ></ha-icon>
      </button>
      <div class="sb-exp-body">${params.body}</div>
    </div>
  `;
}

// remote-card/src/editor-sections/option-row.ts
function renderOptionRow(params) {
  const onSwitchChange = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const target = ev.target;
    params.onSet(!!target.checked);
  };
  const onLabelClick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    params.onSet(!params.checked);
  };
  return b2`
    <div class="sb-opt-row ${params.className ?? ""}">
      <label class="sb-opt-head">
        <div class="sb-opt-main">
          <div class="sb-opt-label-wrap" @click=${onLabelClick}>
            <span class="sb-opt-label">${params.label}</span>
            ${params.link ? b2`
                  <a
                    class="sb-opt-link"
                    href=${params.link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title=${params.link.title}
                    aria-label=${params.link.ariaLabel}
                    @click=${(ev) => ev.stopPropagation()}
                  >
                    <ha-icon icon="mdi:help-circle-outline"></ha-icon>
                  </a>
                ` : A}
          </div>
          ${params.description ? b2`<div class="sb-opt-desc">${params.description}</div>` : A}
        </div>
        <ha-switch .checked=${params.checked} @change=${onSwitchChange}></ha-switch>
      </label>
      ${params.sub ?? A}
    </div>
  `;
}
function renderFormRow(form, className = "") {
  return b2`<div class="sb-opt-row sb-opt-row--form ${className}">${form}</div>`;
}

// remote-card/src/editor-sections/general-options.ts
var INITIAL_VIEW_FIELD = "open_device";
var LONG_PRESS_BUTTONS_FIELD = "long_press_buttons";
var computeSubFormLabel = (schema) => {
  if (schema.name === INITIAL_VIEW_FIELD) return str().editor.initialView;
  if (schema.name === LONG_PRESS_BUTTONS_FIELD) return "";
  return schema.name;
};
var computeSubFormHelper = (schema) => schema.name === INITIAL_VIEW_FIELD ? str().editor.initialViewHelper : void 0;
function longPressGroupLabel(group, strings = str()) {
  if (group === "volume") return strings.editor.volume;
  if (group === "channel") return strings.editor.channel;
  if (group === "dpad") return strings.groups.dpad || group;
  return group;
}
function renderGeneralOptionsSection(params) {
  const keyCaptureRow = renderOptionRow({
    className: "sb-opt-key-capture",
    label: str().editor.keyCapture,
    description: str().editor.keyCaptureDescription,
    checked: params.automationAssistEnabled,
    onSet: params.onSetAutomationAssist,
    link: {
      href: KEY_CAPTURE_HELP_URL,
      title: str().editor.keyCaptureLearnMore,
      ariaLabel: str().editor.keyCaptureDocsAria
    }
  });
  const deviceMode = params.deviceMode;
  const deviceModeRow = deviceMode ? renderOptionRow({
    className: "sb-opt-device-mode",
    label: str().editor.enableDeviceMode,
    description: str().editor.deviceModeDescription,
    checked: deviceMode.enabled,
    onSet: deviceMode.onSetEnabled,
    sub: deviceMode.enabled ? b2`
              <div class="sb-opt-sub">
                <ha-form
                  .hass=${params.hass}
                  .schema=${[
      {
        name: INITIAL_VIEW_FIELD,
        required: true,
        selector: {
          select: { mode: "dropdown", options: deviceMode.options }
        }
      }
    ]}
                  .data=${{ [INITIAL_VIEW_FIELD]: deviceMode.openDevice }}
                  .computeLabel=${computeSubFormLabel}
                  .computeHelper=${computeSubFormHelper}
                  @value-changed=${(ev) => {
      ev.stopPropagation();
      deviceMode.onSetOpenDevice(
        String(ev.detail?.value?.[INITIAL_VIEW_FIELD] ?? "")
      );
    }}
                ></ha-form>
              </div>
            ` : A
  }) : A;
  const longPress = params.longPress;
  const longPressRow = renderOptionRow({
    className: "sb-opt-long-press",
    label: str().editor.longPress,
    description: str().editor.longPressDescription,
    checked: longPress.enabled,
    onSet: longPress.onSetEnabled,
    sub: longPress.enabled ? b2`
          <div class="sb-opt-sub sb-opt-sub--list">
            <div class="sb-opt-sub-label">${str().editor.longPressButtons}</div>
            <ha-form
              .hass=${params.hass}
              .schema=${[
      {
        name: LONG_PRESS_BUTTONS_FIELD,
        selector: {
          select: {
            multiple: true,
            mode: "list",
            options: LONG_PRESS_GROUPS.map((group) => ({
              value: group,
              label: longPressGroupLabel(group)
            }))
          }
        }
      }
    ]}
              .data=${{ [LONG_PRESS_BUTTONS_FIELD]: longPress.selected }}
              .computeLabel=${computeSubFormLabel}
              @value-changed=${(ev) => {
      ev.stopPropagation();
      const raw = ev.detail?.value?.[LONG_PRESS_BUTTONS_FIELD];
      longPress.onSetSelected(
        Array.isArray(raw) ? raw.map((value) => String(value)) : []
      );
    }}
            ></ha-form>
          </div>
        ` : A
  });
  const body = b2`
    <div class="sb-opt-list">${keyCaptureRow}${deviceModeRow}${longPressRow}</div>
  `;
  return renderEditorExpander({
    expanded: params.expanded,
    icon: "mdi:tune",
    title: str().editor.generalOptionsTitle,
    onToggle: params.onToggleExpanded,
    body
  });
}

// remote-card/src/editor-sections/shortcuts.ts
var SHORTCUT_ICON_FIELD = "icon";
var SHORTCUT_COMMAND_FIELD = "command";
function slotLabel(slot) {
  if (slot === "left") return str().editor.shortcutSlotLeft;
  if (slot === "middle") return str().editor.shortcutSlotMiddle;
  return str().editor.shortcutSlotRight;
}
var computeShortcutFieldLabel = (schema) => {
  if (schema.name === SHORTCUT_ICON_FIELD) return str().editor.shortcutIcon;
  if (schema.name === SHORTCUT_COMMAND_FIELD) return str().editor.shortcutCommand;
  return schema.name;
};
function renderShortcutsSlotStrip(params) {
  return b2`
    <div class="sb-shortcut-strip">
      ${params.slots.map((view) => {
    const isOpen = params.openSlot === view.slot;
    const configured = view.icon != null;
    const className = [
      "sb-shortcut-slot",
      ...configured ? ["is-configured"] : [],
      ...isOpen ? ["is-open"] : []
    ].join(" ");
    return b2`
          <button
            type="button"
            class=${className}
            aria-label=${slotLabel(view.slot)}
            aria-expanded=${isOpen ? "true" : "false"}
            @click=${(ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      params.onToggleSlot(view.slot);
    }}
          >
            ${configured ? b2`<ha-icon icon=${view.icon}></ha-icon>` : A}
          </button>
        `;
  })}
    </div>
  `;
}
function renderShortcutsRowPanel(params) {
  if (params.commandsStatus === "loading") {
    return b2`
      <div class="sb-shortcut-panel">
        <div class="sb-shortcut-note">${str().editor.shortcutsCommandsLoading}</div>
      </div>
    `;
  }
  if (params.commandsStatus === "cache_miss") {
    return b2`
      <div class="sb-shortcut-panel">
        <div class="sb-shortcut-note">${str().editor.shortcutsCommandsUnavailable}</div>
      </div>
    `;
  }
  if (params.commandsStatus === "error") {
    return b2`
      <div class="sb-shortcut-panel">
        <div class="sb-shortcut-note">${str().editor.shortcutsCommandsError}</div>
      </div>
    `;
  }
  const options = params.commands.map((command) => ({
    value: String(command.command_id),
    label: command.name
  }));
  const draftCommand = params.draftCommandId != null ? String(params.draftCommandId) : "";
  if (draftCommand && !options.some((option) => option.value === draftCommand)) {
    options.push({
      value: draftCommand,
      label: str().editor.shortcutCommandMissing(draftCommand)
    });
  }
  return b2`
    <div class="sb-shortcut-panel">
      <ha-form
        .hass=${params.hass}
        .schema=${[
    {
      name: SHORTCUT_ICON_FIELD,
      required: true,
      selector: { icon: {} }
    },
    {
      name: SHORTCUT_COMMAND_FIELD,
      required: true,
      selector: { select: { mode: "dropdown", options } }
    }
  ]}
        .data=${{
    [SHORTCUT_ICON_FIELD]: params.draftIcon,
    [SHORTCUT_COMMAND_FIELD]: draftCommand
  }}
        .computeLabel=${computeShortcutFieldLabel}
        @value-changed=${(ev) => {
    ev.stopPropagation();
    const value = ev.detail?.value || {};
    const icon = String(value[SHORTCUT_ICON_FIELD] ?? "");
    const rawCommand = String(value[SHORTCUT_COMMAND_FIELD] ?? "");
    const commandId = rawCommand !== "" && Number.isFinite(Number(rawCommand)) ? Number(rawCommand) : null;
    params.onDraftChanged(icon, commandId);
  }}
      ></ha-form>
      <div class="sb-shortcut-panel-footer">
        <button
          type="button"
          class="sb-reset-btn"
          @click=${(ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    params.onReset(params.openSlot);
  }}
        >
          ${str().editor.shortcutReset}
        </button>
      </div>
    </div>
  `;
}

// remote-card/src/editor-sections/styling-options.ts
var computeEditorFieldLabel = (schema) => str().editor.fieldLabels[schema.name] || schema.name;
var DEFAULT_BACKGROUND_OVERRIDE = [255, 255, 255];
function renderStylingOptionsSection(params) {
  const config = params.config;
  const overrideOn = !!params.config.use_background_override || !!params.config.background_override;
  const onFormValueChanged = (ev) => {
    ev.stopPropagation();
    params.onValueChanged(ev.detail.value);
  };
  const fieldForm = (schema, data) => b2`
    <ha-form
      .hass=${params.hass}
      .schema=${[schema]}
      .data=${data}
      .computeLabel=${computeEditorFieldLabel}
      @value-changed=${onFormValueChanged}
    ></ha-form>
  `;
  const themeRow = renderFormRow(
    fieldForm({ name: "theme", selector: { theme: {} } }, { theme: config.theme || "" }),
    "sb-opt-theme"
  );
  const maxWidthRow = renderFormRow(
    fieldForm(
      {
        name: "max_width",
        selector: {
          number: { min: 230, max: 1200, step: 5, unit_of_measurement: "px" }
        }
      },
      { max_width: config.max_width ?? 360 }
    ),
    "sb-opt-max-width"
  );
  const resolvedKeyStyle = keyStyleFromConfig(config);
  const panelsOn = tintedPanelsFromConfig(config);
  const legacyPanel = config.key_style === "panel";
  const onKeyStyleChanged = (ev) => {
    ev.stopPropagation();
    const value = { ...ev.detail.value };
    if (legacyPanel) value.tinted_panels = true;
    params.onValueChanged(value);
  };
  const keyStyleRow = renderFormRow(
    b2`
      <ha-form
        .hass=${params.hass}
        .schema=${[
      {
        name: "key_style",
        required: true,
        selector: {
          select: {
            mode: "dropdown",
            options: [
              { value: "flat", label: str().editor.keyStyleFlat },
              { value: "tinted", label: str().editor.keyStyleTinted },
              { value: "elevated", label: str().editor.keyStyleElevated },
              { value: "glossy", label: str().editor.keyStyleGlossy }
            ]
          }
        }
      }
    ]}
        .data=${{ key_style: resolvedKeyStyle }}
        .computeLabel=${computeEditorFieldLabel}
        @value-changed=${onKeyStyleChanged}
      ></ha-form>
    `,
    "sb-opt-key-style"
  );
  const panelsRow = renderOptionRow({
    className: "sb-opt-tinted-panels",
    label: str().editor.tintedPanels,
    description: str().editor.tintedPanelsDescription,
    checked: panelsOn,
    onSet: (enabled) => {
      params.onValueChanged(
        legacyPanel ? { key_style: resolvedKeyStyle, tinted_panels: enabled } : { tinted_panels: enabled }
      );
    }
  });
  const backgroundRow = renderOptionRow({
    className: "sb-opt-background",
    label: str().editor.fieldLabels.use_background_override,
    checked: overrideOn,
    onSet: (enabled) => {
      params.onValueChanged(
        enabled ? {
          use_background_override: true,
          background_override: config.background_override ?? DEFAULT_BACKGROUND_OVERRIDE
        } : { use_background_override: false }
      );
    },
    sub: overrideOn ? b2`
          <div class="sb-opt-sub">
            ${fieldForm(
      { name: "background_override", selector: { color_rgb: {} } },
      { background_override: config.background_override ?? DEFAULT_BACKGROUND_OVERRIDE }
    )}
          </div>
        ` : A
  });
  const body = b2`<div class="sb-opt-list">${themeRow}${maxWidthRow}${keyStyleRow}${panelsRow}${backgroundRow}</div>`;
  return renderEditorExpander({
    expanded: params.expanded,
    icon: "mdi:palette",
    title: str().editor.stylingOptions,
    onToggle: params.onToggleExpanded,
    body
  });
}

// node_modules/lit-html/static.js
var a3 = /* @__PURE__ */ Symbol.for("");
var o5 = (t5) => {
  if (t5?.r === a3) return t5?._$litStatic$;
};
var s4 = (t5) => ({ _$litStatic$: t5, r: a3 });
var l3 = /* @__PURE__ */ new Map();
var n4 = (t5) => (r6, ...e6) => {
  const a4 = e6.length;
  let s7, i7;
  const n7 = [], u6 = [];
  let c7, $3 = 0, f4 = false;
  for (; $3 < a4; ) {
    for (c7 = r6[$3]; $3 < a4 && void 0 !== (i7 = e6[$3], s7 = o5(i7)); ) c7 += s7 + r6[++$3], f4 = true;
    $3 !== a4 && u6.push(i7), n7.push(c7), $3++;
  }
  if ($3 === a4 && n7.push(r6[a4]), f4) {
    const t6 = n7.join("$$lit$$");
    void 0 === (r6 = l3.get(t6)) && (n7.raw = n7, l3.set(t6, r6 = n7)), e6 = u6;
  }
  return t5(r6, ...e6);
};
var u3 = n4(b2);
var c4 = n4(w);
var $2 = n4(T);

// node_modules/lit-html/directive-helpers.js
var { I: t3 } = j;
var i5 = (o8) => o8;
var r4 = (o8) => void 0 === o8.strings;
var s5 = () => document.createComment("");
var v2 = (o8, n7, e6) => {
  const l4 = o8._$AA.parentNode, d3 = void 0 === n7 ? o8._$AB : n7._$AA;
  if (void 0 === e6) {
    const i7 = l4.insertBefore(s5(), d3), n8 = l4.insertBefore(s5(), d3);
    e6 = new t3(i7, n8, o8, o8.options);
  } else {
    const t5 = e6._$AB.nextSibling, n8 = e6._$AM, c7 = n8 !== o8;
    if (c7) {
      let t6;
      e6._$AQ?.(o8), e6._$AM = o8, void 0 !== e6._$AP && (t6 = o8._$AU) !== n8._$AU && e6._$AP(t6);
    }
    if (t5 !== d3 || c7) {
      let o9 = e6._$AA;
      for (; o9 !== t5; ) {
        const t6 = i5(o9).nextSibling;
        i5(l4).insertBefore(o9, d3), o9 = t6;
      }
    }
  }
  return e6;
};
var u4 = (o8, t5, i7 = o8) => (o8._$AI(t5, i7), o8);
var m2 = {};
var p3 = (o8, t5 = m2) => o8._$AH = t5;
var M2 = (o8) => o8._$AH;
var h3 = (o8) => {
  o8._$AR(), o8._$AA.remove();
};

// node_modules/lit-html/directive.js
var t4 = { ATTRIBUTE: 1, CHILD: 2, PROPERTY: 3, BOOLEAN_ATTRIBUTE: 4, EVENT: 5, ELEMENT: 6 };
var e4 = (t5) => (...e6) => ({ _$litDirective$: t5, values: e6 });
var i6 = class {
  constructor(t5) {
  }
  get _$AU() {
    return this._$AM._$AU;
  }
  _$AT(t5, e6, i7) {
    this._$Ct = t5, this._$AM = e6, this._$Ci = i7;
  }
  _$AS(t5, e6) {
    return this.update(t5, e6);
  }
  update(t5, e6) {
    return this.render(...e6);
  }
};

// node_modules/lit-html/async-directive.js
var s6 = (i7, t5) => {
  const e6 = i7._$AN;
  if (void 0 === e6) return false;
  for (const i8 of e6) i8._$AO?.(t5, false), s6(i8, t5);
  return true;
};
var o6 = (i7) => {
  let t5, e6;
  do {
    if (void 0 === (t5 = i7._$AM)) break;
    e6 = t5._$AN, e6.delete(i7), i7 = t5;
  } while (0 === e6?.size);
};
var r5 = (i7) => {
  for (let t5; t5 = i7._$AM; i7 = t5) {
    let e6 = t5._$AN;
    if (void 0 === e6) t5._$AN = e6 = /* @__PURE__ */ new Set();
    else if (e6.has(i7)) break;
    e6.add(i7), c5(t5);
  }
};
function h4(i7) {
  void 0 !== this._$AN ? (o6(this), this._$AM = i7, r5(this)) : this._$AM = i7;
}
function n5(i7, t5 = false, e6 = 0) {
  const r6 = this._$AH, h6 = this._$AN;
  if (void 0 !== h6 && 0 !== h6.size) if (t5) if (Array.isArray(r6)) for (let i8 = e6; i8 < r6.length; i8++) s6(r6[i8], false), o6(r6[i8]);
  else null != r6 && (s6(r6, false), o6(r6));
  else s6(this, i7);
}
var c5 = (i7) => {
  i7.type == t4.CHILD && (i7._$AP ?? (i7._$AP = n5), i7._$AQ ?? (i7._$AQ = h4));
};
var f3 = class extends i6 {
  constructor() {
    super(...arguments), this._$AN = void 0;
  }
  _$AT(i7, t5, e6) {
    super._$AT(i7, t5, e6), r5(this), this.isConnected = i7._$AU;
  }
  _$AO(i7, t5 = true) {
    i7 !== this.isConnected && (this.isConnected = i7, i7 ? this.reconnected?.() : this.disconnected?.()), t5 && (s6(this, i7), o6(this));
  }
  setValue(t5) {
    if (r4(this._$Ct)) this._$Ct._$AI(t5, this);
    else {
      const i7 = [...this._$Ct._$AH];
      i7[this._$Ci] = t5, this._$Ct._$AI(i7, this, 0);
    }
  }
  disconnected() {
  }
  reconnected() {
  }
};

// node_modules/lit-html/directives/ref.js
var e5 = () => new h5();
var h5 = class {
};
var o7 = /* @__PURE__ */ new WeakMap();
var n6 = e4(class extends f3 {
  render(i7) {
    return A;
  }
  update(i7, [s7]) {
    const e6 = s7 !== this.G;
    return e6 && void 0 !== this.G && this.rt(void 0), (e6 || this.lt !== this.ct) && (this.G = s7, this.ht = i7.options?.host, this.rt(this.ct = i7.element)), A;
  }
  rt(t5) {
    if (this.isConnected || (t5 = void 0), "function" == typeof this.G) {
      const i7 = this.ht ?? globalThis;
      let s7 = o7.get(i7);
      void 0 === s7 && (s7 = /* @__PURE__ */ new WeakMap(), o7.set(i7, s7)), void 0 !== s7.get(this.G) && this.G.call(this.ht, void 0), s7.set(this.G, t5), void 0 !== t5 && this.G.call(this.ht, t5);
    } else this.G.value = t5;
  }
  get lt() {
    return "function" == typeof this.G ? o7.get(this.ht ?? globalThis)?.get(this.G) : this.G?.value;
  }
  disconnected() {
    this.lt === this.ct && this.rt(void 0);
  }
  reconnected() {
    this.rt(this.ct);
  }
});

// remote-card/src/editor-sections/group-order.ts
var stopEvent = (ev) => {
  ev.preventDefault();
  ev.stopPropagation();
};
var containSortableEvent = (ev) => {
  ev.stopPropagation();
  if (typeof ev.stopImmediatePropagation === "function") {
    ev.stopImmediatePropagation();
  }
};
var containSelectCloseEvents = (el) => {
  if (!el) return;
  const flagged = el;
  if (flagged.__sbCloseContained) return;
  flagged.__sbCloseContained = true;
  selectCloseEvents().forEach((eventName) => {
    el.addEventListener(eventName, (ev) => ev.stopPropagation());
  });
};
function renderSwitchItem(text, checked, onSet, disabled = false) {
  const onChange = (ev) => {
    stopEvent(ev);
    if (disabled) return;
    const target = ev.target;
    onSet(!!target.checked);
  };
  return b2`
    <div class="sb-layout-switch-item${disabled ? " is-disabled" : ""}">
      <ha-switch aria-label=${text} .checked=${checked} .disabled=${disabled} @change=${onChange}></ha-switch>
      <div class="sb-layout-switch-label">${text}</div>
    </div>
  `;
}
var emptySlot = b2`
  <div class="sb-layout-switch-item sb-layout-switch-item-empty" aria-hidden="true"></div>
`;
function renderIconButton(icon, aria, disabled, onClick) {
  return b2`
    <button
      type="button"
      class="sb-icon-btn"
      .disabled=${disabled}
      aria-label=${aria}
      @click=${(ev) => {
    stopEvent(ev);
    if (disabled) return;
    onClick();
  }}
    >
      <ha-icon icon=${icon}></ha-icon>
    </button>
  `;
}
function renderGroupOrderSection(params) {
  const selectionValues = new Set(params.selectionOptions.map((o8) => o8.value));
  const handleLayoutSelect = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation?.();
    const detailValue = ev.detail?.value;
    const targetValue = ev.target?.value;
    const selected = detailValue ?? targetValue ?? "";
    params.onSelectLayout(selectionValues.has(selected) ? selected : "default");
  };
  const itemTag = s4(selectItemTagName());
  const layoutSelect = b2`
    <ha-select
      .fixedMenuPosition=${true}
      .label=${str().editor.layoutSelectLabel}
      .hass=${params.hass}
      .value=${selectValueCompat(params.selection, params.selectionOptions)}
      @selected=${handleLayoutSelect}
      @change=${handleLayoutSelect}
      ${n6(containSelectCloseEvents)}
    >
      ${params.selectionOptions.map(
    (option) => u3`
          <${itemTag}
            class=${option.kind === "default" ? "sb-option-default" : ""}
            .value=${option.value}
          >${option.label}</${itemTag}>
        `
  )}
    </ha-select>
  `;
  const stepButton = (icon, delta, label) => {
    const disabled = !params.asRows || delta < 0 && params.visibleRows <= MIN_ROW_VISIBLE_ROWS || delta > 0 && params.visibleRows >= MAX_ROW_VISIBLE_ROWS;
    return b2`
      <button
        type="button"
        class="sb-icon-btn"
        aria-label=${label}
        .disabled=${disabled}
        @click=${(ev) => {
      stopEvent(ev);
      if (disabled) return;
      const next = Math.max(
        MIN_ROW_VISIBLE_ROWS,
        Math.min(MAX_ROW_VISIBLE_ROWS, params.visibleRows + delta)
      );
      if (next === params.visibleRows) return;
      params.onSetMfRowVisibleRows(next);
    }}
      >
        <ha-icon icon=${icon}></ha-icon>
      </button>
    `;
  };
  const mfRow = b2`
    <div class="sb-layout-row sb-mf-rows-row">
      <div class="sb-layout-switch-item">
        <ha-switch
          aria-label=${params.isDeviceSelection ? str().editor.commandsAsRows : str().editor.macrosFavoritesAsRows}
          .checked=${params.asRows}
          @change=${(ev) => {
    stopEvent(ev);
    const target = ev.target;
    params.onSetMfAsRows(!!target.checked);
  }}
        ></ha-switch>
        <div class="sb-layout-switch-label">
          ${params.isDeviceSelection ? str().editor.commandsAsRows : str().editor.macrosFavoritesAsRows}
        </div>
      </div>
      <div
        class="sb-layout-switch-item sb-mf-rows-stepper-item${params.asRows ? "" : " is-disabled"}"
      >
        <div class="sb-layout-switch-label">${str().editor.visibleRows}</div>
        <div class="sb-rows-stepper">
          ${stepButton("mdi:minus", -1, str().editor.fewerVisibleRows)}
          <div class="sb-rows-value">${String(params.visibleRows)}</div>
          ${stepButton("mdi:plus", 1, str().editor.moreVisibleRows)}
        </div>
      </div>
    </div>
  `;
  const menuAvailable = !params.isDeviceSelection && params.favoriteDeviceNamesAvailable;
  const hasRowMenu = (key) => menuAvailable && MF_MENU_KEYS.has(key);
  const rowMenuPanel = (key) => b2`
    <div class="sb-row-menu-panel" id=${`sb-row-menu-${key}`}>
      ${renderSwitchItem(
    str().editor.favoriteDeviceNames,
    params.favoriteDeviceNames,
    params.onSetFavoriteDeviceNames
  )}
    </div>
  `;
  const rowMenuButton = (key) => {
    if (!hasRowMenu(key)) {
      return menuAvailable ? b2`<div class="sb-row-menu-spacer" aria-hidden="true"></div>` : b2``;
    }
    const open = params.rowMenuKey === key;
    const label = params.groupLabel(key);
    return b2`
      <button
        type="button"
        class="sb-icon-btn sb-row-menu-btn${open ? " is-open" : ""}"
        aria-label=${str().editor.rowOptions(label)}
        aria-expanded=${open ? "true" : "false"}
        aria-controls=${`sb-row-menu-${key}`}
        @click=${(ev) => {
      stopEvent(ev);
      params.onToggleRowMenu(key);
    }}
      >
        <ha-icon icon="mdi:dots-horizontal"></ha-icon>
      </button>
    `;
  };
  const rowTail = (key, index) => b2`
    <div class="sb-row-tail">${rowMenuButton(key)}${moveControl(key, index)}</div>
    ${params.rowMenuKey === key && hasRowMenu(key) ? rowMenuPanel(key) : A}
  `;
  const moveControl = (key, index) => {
    if (params.sortableReady) {
      const last = params.visibleOrder.length - 1;
      return b2`
        <div
          class="sb-drag-handle"
          role="button"
          tabindex="0"
          data-group-key=${key}
          aria-label=${str().editor.reorderGroupHandle(params.groupLabel(key))}
          @keydown=${(ev) => {
        const delta = ev.key === "ArrowUp" ? -1 : ev.key === "ArrowDown" ? 1 : 0;
        if (!delta) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (delta < 0 && index === 0 || delta > 0 && index === last) return;
        const root = ev.currentTarget.getRootNode();
        params.onMoveGroupByKey(key, delta);
        requestAnimationFrame(() => {
          root.querySelector(`.sb-drag-handle[data-group-key="${key}"]`)?.focus();
        });
      }}
        >
          <ha-icon icon="mdi:drag-vertical-variant"></ha-icon>
        </div>
      `;
    }
    return b2`
      <div class="sb-move-wrap">
        ${renderIconButton(
      "mdi:chevron-up",
      str().editor.moveGroupUp(params.groupLabel(key)),
      index === 0,
      () => params.onMoveGroupByKey(key, -1)
    )}
        ${renderIconButton(
      "mdi:chevron-down",
      str().editor.moveGroupDown(params.groupLabel(key)),
      index === params.visibleOrder.length - 1,
      () => params.onMoveGroupByKey(key, 1)
    )}
      </div>
    `;
  };
  const orderRow = (key, index) => {
    let cells = A;
    if (key === "activity" && params.showDeviceModeSwitch) {
      const activityOn = params.isGroupEnabled(key);
      cells = b2`
        ${renderSwitchItem(
        params.groupLabel(key),
        activityOn,
        (val) => params.onSetGroupEnabled(key, val)
      )}
        ${renderSwitchItem(
        str().editor.modeToggle,
        activityOn && params.deviceModeEnabled,
        params.onSetDeviceMode,
        !activityOn
      )}
      `;
    } else if (params.isDeviceSelection && (key === "macro_favorites" || key === "macros_row")) {
      cells = b2`
        ${renderSwitchItem(str().editor.commands, params.commandsEnabled, params.onSetCommands)}
        ${renderSwitchItem(str().editor.power, params.powerEnabled, params.onSetPower)}
      `;
    } else if (key === "macro_favorites") {
      cells = b2`
        ${renderSwitchItem(str().editor.macros, params.macroEnabled, params.onSetMacro)}
        ${renderSwitchItem(str().editor.favorites, params.favoritesEnabled, params.onSetFavorites)}
      `;
    } else if (key === "macros_row") {
      cells = b2`
        ${renderSwitchItem(str().editor.macros, params.macroEnabled, params.onSetMacro)}
        ${emptySlot}
      `;
    } else if (key === "favorites_row") {
      cells = b2`
        ${renderSwitchItem(str().editor.favorites, params.favoritesEnabled, params.onSetFavorites)}
        ${emptySlot}
      `;
    } else if (key === "mid") {
      cells = b2`
        ${renderSwitchItem(str().editor.volume, params.volumeEnabled, params.onSetVolume)}
        ${renderSwitchItem(str().editor.channel, params.channelEnabled, params.onSetChannel)}
      `;
    } else if (key === "dpad") {
      const touchpadSwitch = renderSwitchItem(str().editor.touchpad, params.touchpadEnabled, params.onSetTouchpad);
      cells = b2`
        ${renderSwitchItem(
        params.groupLabel(key),
        params.isGroupEnabled(key),
        (val) => params.onSetGroupEnabled(key, val)
      )}
        ${params.showNumpadSwitch ? b2`${renderSwitchItem(str().editor.numpad, params.numpadEnabled, params.onSetNumpad)}<div class="sb-layout-cell-below">${touchpadSwitch}</div>` : touchpadSwitch}
      `;
      return b2`
        <div class="sb-layout-row sb-layout-row-order${params.showNumpadSwitch ? " sb-layout-row-order--three" : ""}">
          ${cells}${rowTail(key, index)}
        </div>
      `;
    } else if (key === "media") {
      cells = b2`
        ${renderSwitchItem(str().editor.mediaControls, params.mediaEnabled, params.onSetMedia)}
        ${params.isEditorX2 ? renderSwitchItem(str().editor.dvr, params.dvrEnabled, params.onSetDvr) : emptySlot}
      `;
    } else if (key === "shortcuts") {
      cells = b2`
        ${renderSwitchItem(
        params.groupLabel(key),
        params.isGroupEnabled(key),
        (val) => params.onSetGroupEnabled(key, val)
      )}
        ${params.shortcutsStrip === A ? emptySlot : params.shortcutsStrip}
      `;
      return b2`
        <div class="sb-layout-row sb-layout-row-order">
          ${cells}${rowTail(key, index)}${params.shortcutsPanel}
        </div>
      `;
    } else {
      cells = b2`
        ${renderSwitchItem(
        params.groupLabel(key),
        params.isGroupEnabled(key),
        (val) => params.onSetGroupEnabled(key, val)
      )}
        ${emptySlot}
      `;
    }
    return b2`
      <div class="sb-layout-row sb-layout-row-order">${cells}${rowTail(key, index)}</div>
    `;
  };
  const rowsHost = b2`
    <div class="sb-layout-rows">${params.visibleOrder.map(orderRow)}</div>
  `;
  const rows = params.sortableReady ? b2`
        <ha-sortable
          draggable-selector=".sb-layout-row-order"
          handle-selector=".sb-drag-handle"
          animation="180"
          @item-added=${containSortableEvent}
          @item-removed=${containSortableEvent}
          @drag-start=${containSortableEvent}
          @drag-end=${containSortableEvent}
          @item-moved=${(ev) => {
    containSortableEvent(ev);
    const oldIndex = Number(ev.detail?.oldIndex);
    const newIndex = Number(ev.detail?.newIndex);
    if (!Number.isInteger(oldIndex) || !Number.isInteger(newIndex)) return;
    params.onMoveGroupByVisibleIndex(oldIndex, newIndex);
  }}
        >
          ${rowsHost}
        </ha-sortable>
      ` : rowsHost;
  const body = b2`
    <div class="sb-layout-card">
      <div class="sb-layout-row">
        <div class="sb-layout-actions sb-layout-actions-full">${layoutSelect}</div>
      </div>
      <div class="sb-layout-note">${params.selectionNote}</div>
      ${rows}
      ${mfRow}
      <div class="sb-layout-footer">
        <button
          type="button"
          class="sb-reset-btn"
          @click=${(ev) => {
    stopEvent(ev);
    params.onResetGroupOrder();
  }}
        >
          ${str().editor.resetDefaultLayout}
        </button>
      </div>
    </div>
  `;
  return renderEditorExpander({
    expanded: params.expanded,
    icon: "mdi:sort",
    title: str().editor.layoutOptions,
    onToggle: params.onToggleExpanded,
    body
  });
}

// remote-card/src/remote-card-editor-element.ts
var CARD_SETTING_DEFAULTS = {
  theme: "",
  max_width: 360,
  shrink: 0,
  show_automation_assist: false,
  background_override: null,
  key_style: "flat",
  tinted_panels: false
};
var ENTITY_FORM_SCHEMA = [
  {
    name: "entity",
    selector: {
      entity: {
        filter: [
          { domain: "remote", integration: "sofabaton_x1s" },
          { domain: "remote", integration: "sofabaton_hub" }
        ]
      }
    },
    required: true
  }
];
var OPEN_WITH_CURRENT = "current";
var SofabatonRemoteCardEditor = class extends i4 {
  constructor() {
    super(...arguments);
    this._hass = null;
    this._config = { entity: "" };
    this._configInitialized = false;
    this._previewActivity = null;
    this._layoutSelection = "default";
    this._generalExpanded = false;
    this._stylingExpanded = false;
    this._layoutExpanded = false;
    this._editorIntegrationDomain = null;
    this._editorIntegrationEntityId = null;
    this._editorIntegrationDetectingFor = null;
    this._sortableDefinePending = false;
    // Shortcuts slot editor state (shortcuts-row-plan.md §4.2/§4.3). The open
    // slot's draft lives here, NOT in config: a slot is written only once both
    // icon and command are valid, so config never holds a half-configured slot.
    this._shortcutOpenSlot = null;
    this._shortcutDraftIcon = "";
    this._shortcutDraftCommand = null;
    /** Editor-lifetime keymap cache, keyed by device id. */
    this._editorKeymaps = {};
    /** Group-order row whose "..." options panel is folded out, if any. */
    this._rowMenuKey = null;
  }
  // ---------- shortcuts (device selections only) ----------
  /**
   * Fetch one device's commands for the shortcut command select — the same
   * cache-first WS the card uses; the editor never invalidates it.
   */
  _ensureEditorKeymap(deviceId) {
    const key = String(deviceId);
    if (this._editorKeymaps[key]) return;
    const entityId = String(this._config?.entity || "");
    const remoteState = entityId ? this._hass?.states?.[entityId] : null;
    const entryId = String(
      remoteState?.attributes?.entry_id ?? ""
    );
    if (!entryId || !this._hass?.callWS) return;
    this._editorKeymaps[key] = { status: "loading", commands: [] };
    void this._hass.callWS({
      type: "sofabaton_x1s/device/keymap",
      entry_id: entryId,
      device_id: deviceId
    }).then((response) => {
      const keymap = response?.keymap;
      if (!keymap) {
        this._editorKeymaps[key] = { status: "cache_miss", commands: [] };
        return;
      }
      const commands = (Array.isArray(keymap.commands) ? keymap.commands : []).map((command) => ({
        command_id: Number(command?.command_id),
        name: String(command?.name ?? "")
      })).filter((command) => Number.isFinite(command.command_id) && command.name).sort((a4, b3) => a4.name.localeCompare(b3.name));
      this._editorKeymaps[key] = { status: "ready", commands };
    }).catch(() => {
      this._editorKeymaps[key] = { status: "error", commands: [] };
    }).then(() => this.requestUpdate());
  }
  _toggleRowMenu(key) {
    this._rowMenuKey = this._rowMenuKey === key ? null : key;
    this.requestUpdate();
  }
  /**
   * "As rows" swaps the combined macro_favorites row for the macros_row /
   * favorites_row pair (and back); an open "..." panel follows the
   * favorites onto the row that replaces its own.
   */
  _setMfAsRows(enabled) {
    if (this._rowMenuKey && MF_MENU_KEYS.has(this._rowMenuKey)) {
      this._rowMenuKey = enabled ? "favorites_row" : "macro_favorites";
    }
    this._updateLayoutConfig(mfAsRowsPatch(enabled));
  }
  _clearShortcutPanel() {
    this._shortcutOpenSlot = null;
    this._shortcutDraftIcon = "";
    this._shortcutDraftCommand = null;
  }
  _toggleShortcutSlot(slot) {
    if (this._shortcutOpenSlot === slot) {
      this._clearShortcutPanel();
    } else {
      this._shortcutOpenSlot = slot;
      const deviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
      const stored = deviceShortcutsFromConfig(this._config, deviceId)[slot];
      this._shortcutDraftIcon = stored?.icon ?? "";
      this._shortcutDraftCommand = stored?.command_id ?? null;
    }
    this.requestUpdate();
  }
  /**
   * Draft edit: config is written (and the preview updates) the moment both
   * fields are valid; an incomplete draft leaves the stored slot untouched.
   */
  _onShortcutDraftChanged(icon, commandId) {
    this._shortcutDraftIcon = icon;
    this._shortcutDraftCommand = commandId;
    const deviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
    const slot = this._shortcutOpenSlot;
    if (deviceId != null && slot && icon.trim() && commandId != null) {
      const { nextConfig } = applyShortcutSlotPatch(this._config, deviceId, slot, {
        icon: icon.trim(),
        command_id: commandId
      });
      if (JSON.stringify(nextConfig) !== JSON.stringify(this._config)) {
        this._config = nextConfig;
        this._fireChanged();
      }
    }
    this.requestUpdate();
  }
  _resetShortcutSlot(slot) {
    const deviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
    if (deviceId == null) return;
    const { nextConfig } = applyShortcutSlotPatch(this._config, deviceId, slot, null);
    this._config = nextConfig;
    this._shortcutDraftIcon = "";
    this._shortcutDraftCommand = null;
    this._fireChanged();
    this.requestUpdate();
  }
  // ---------- integration detection (x1s vs hub) ----------
  async _ensureEditorIntegration() {
    if (!this._hass?.callWS || !this._config?.entity) return;
    const entityId = String(this._config.entity);
    if (this._editorIntegrationEntityId === entityId && this._editorIntegrationDomain)
      return;
    if (this._editorIntegrationDetectingFor === entityId) return;
    this._editorIntegrationDetectingFor = entityId;
    try {
      const entry = await this._hass.callWS({
        type: "config/entity_registry/get",
        entity_id: entityId
      });
      this._editorIntegrationDomain = String(entry?.platform || "");
      this._editorIntegrationEntityId = entityId;
    } catch (e6) {
      this._editorIntegrationDomain = null;
      this._editorIntegrationEntityId = entityId;
    } finally {
      this._editorIntegrationDetectingFor = null;
    }
    this.requestUpdate();
  }
  _isHubIntegrationForEditor() {
    return String(this._editorIntegrationDomain || "") === "sofabaton_hub";
  }
  /**
   * Positive x1s check for every device-mode affordance: an unknown or
   * undetected integration gets NO device UI (leakage prevention), not just
   * the official hub integration.
   */
  _isX1sIntegrationForEditor() {
    return String(this._editorIntegrationDomain || "") === "sofabaton_x1s";
  }
  _deviceModeEnabled() {
    return deviceModeEnabledInConfig(this._config);
  }
  /** Write back the device_mode block, dropping it entirely when empty. */
  _withDeviceModeBlock(mutate) {
    const next = { ...this._config };
    const block = { ...next.device_mode || {} };
    mutate(block);
    if (Object.keys(block).length) {
      next.device_mode = block;
    } else {
      delete next.device_mode;
    }
    return next;
  }
  _setDeviceModeEnabled(enabled) {
    this._config = this._withDeviceModeBlock((block) => {
      if (enabled) {
        delete block.enabled;
      } else {
        block.enabled = false;
        delete block.open_device;
      }
    });
    if (!enabled && isDeviceLayoutKey(this._layoutSelection)) {
      this._layoutSelection = "default";
      this._setPreviewActivityForSelection("default");
    }
    this._fireChanged();
    this.requestUpdate();
  }
  _setOpenDevice(value) {
    if (value !== "" && !Number.isFinite(Number(value))) return;
    const next = this._withDeviceModeBlock((block) => {
      if (value === "") {
        delete block.open_device;
      } else {
        block.open_device = Number(value);
      }
    });
    if (JSON.stringify(next) === JSON.stringify(this._config)) return;
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }
  /** Initial-view select (General Options): the sentinel clears open_device. */
  _onInitialViewChanged(raw) {
    this._setOpenDevice(
      raw == null || raw === "" || raw === OPEN_WITH_CURRENT ? "" : String(raw)
    );
  }
  // ---------- long press ----------
  /** Write back the hold_repeat block, dropping it entirely when disabled. */
  _setLongPressEnabled(enabled) {
    if (enabled === longPressSettings(this._config).enabled) return;
    const next = { ...this._config };
    const block = longPressEnabledPatch(enabled);
    if (block) {
      next.hold_repeat = block;
    } else {
      delete next.hold_repeat;
    }
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }
  _setLongPressGroups(selected) {
    const next = {
      ...this._config,
      hold_repeat: longPressGroupsPatch(longPressBlock(this._config), selected)
    };
    if (JSON.stringify(next) === JSON.stringify(this._config)) return;
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }
  _isEditorX2() {
    return isX2Hub(
      hubVersionFor(this._hass, this._config?.entity),
      this._isHubIntegrationForEditor()
    );
  }
  // ---------- HA wiring ----------
  set hass(hass) {
    this._hass = hass;
    const language = hass?.locale?.language ?? hass?.language;
    setRemoteCardLanguage(language);
    this.lang = remoteCardLanguage();
    this.dir = remoteCardDirection();
    const entityId = String(this._config?.entity || "").trim();
    if (entityId) {
      if (this._editorIntegrationEntityId !== entityId && this._editorIntegrationDetectingFor !== entityId) {
        void this._ensureEditorIntegration();
      }
    }
    this.requestUpdate();
  }
  get hass() {
    return this._hass;
  }
  setConfig(config) {
    const incomingConfig = { ...config || {} };
    const isInitialEditorConfig = !this._configInitialized;
    this._configInitialized = true;
    if ("preview_activity" in incomingConfig) {
      delete incomingConfig.preview_activity;
    }
    if (Object.prototype.hasOwnProperty.call(config, "preview_activity")) {
      this._previewActivity = String(config?.preview_activity ?? "");
      writePreviewActivity(config?.entity, this._previewActivity);
    } else if (this._previewActivity == null) {
      const cached = readPreviewActivity(config?.entity);
      this._previewActivity = cached ?? "";
    }
    if (isInitialEditorConfig) {
      this._layoutSelection = "default";
      this._previewActivity = "";
      writePreviewActivity(config?.entity, "");
      window.dispatchEvent(
        new CustomEvent("sofabaton-preview-activity", {
          detail: { entity: config?.entity, previewActivity: "" }
        })
      );
    }
    const nextEntity = String(incomingConfig?.entity || "");
    if (nextEntity !== String(this._editorIntegrationEntityId || "")) {
      this._editorIntegrationEntityId = null;
      this._editorIntegrationDomain = null;
      this._editorIntegrationDetectingFor = null;
      this._editorKeymaps = {};
      this._clearShortcutPanel();
    }
    if ("commands" in incomingConfig) delete incomingConfig.commands;
    const configUnchanged = !isInitialEditorConfig && JSON.stringify(this._config || {}) === JSON.stringify(incomingConfig);
    this._config = incomingConfig;
    if (configUnchanged) return;
    if (!isInitialEditorConfig) {
      this._syncLayoutSelectionWithPreview();
    }
    this.requestUpdate();
  }
  // ---------- config mutation plumbing ----------
  _fireChanged() {
    const finalConfig = { ...this._config };
    delete finalConfig.use_background_override;
    delete finalConfig.preview_activity;
    delete finalConfig.commands;
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: finalConfig },
        bubbles: true,
        composed: true
      })
    );
  }
  /** Merge handler shared by the entity form and the styling form. */
  _mergeFormValue(value) {
    const newValue = { ...this._config, ...value };
    const entityChanged = newValue.entity !== this._config.entity;
    if (newValue.use_background_override === false) {
      delete newValue.background_override;
    }
    for (const [key, defaultValue] of Object.entries(CARD_SETTING_DEFAULTS)) {
      if (newValue[key] === defaultValue) delete newValue[key];
    }
    if (JSON.stringify(this._config) === JSON.stringify(newValue)) return;
    if (entityChanged) {
      const prevConfig = this._config;
      this._config = { ...prevConfig, entity: newValue.entity };
      this._layoutSelection = "default";
      this._setPreviewActivityForSelection("default");
      this._config = prevConfig;
      if (prevConfig?.entity) {
        writePreviewActivity(prevConfig.entity, "");
        window.dispatchEvent(
          new CustomEvent("sofabaton-preview-activity", {
            detail: { entity: prevConfig.entity, previewActivity: "" }
          })
        );
      }
    }
    this._config = newValue;
    this._fireChanged();
    this.requestUpdate();
  }
  _updateLayoutConfig(patch) {
    const selection = this._layoutSelectionKey();
    const { nextConfig } = applyLayoutConfigPatch(this._config, selection, patch);
    this._config = nextConfig;
    this._fireChanged();
    this.requestUpdate();
  }
  _setAutomationAssistEnabled(enabled) {
    const next = { ...this._config };
    if (enabled) {
      next.show_automation_assist = true;
    } else {
      delete next.show_automation_assist;
    }
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }
  // ---------- layout selection / preview ----------
  _layoutSelectionKey() {
    return this._layoutSelection ?? "default";
  }
  _syncLayoutSelectionWithPreview() {
    const preview = this._previewActivity;
    if (preview == null || preview === "" || preview === "powered_off") {
      this._layoutSelection = "default";
      return;
    }
    this._layoutSelection = String(preview);
  }
  _setPreviewActivityForSelection(selection) {
    const nextPreview = selection === "default" ? "" : String(selection);
    if (this._previewActivity === nextPreview) return;
    this._previewActivity = nextPreview;
    writePreviewActivity(this._config?.entity, nextPreview);
    window.dispatchEvent(
      new CustomEvent("sofabaton-preview-activity", {
        detail: { entity: this._config?.entity, previewActivity: nextPreview }
      })
    );
  }
  _onSelectLayout(selection) {
    if (selection === this._layoutSelectionKey()) return;
    this._layoutSelection = selection;
    this._clearShortcutPanel();
    this._rowMenuKey = null;
    this._setPreviewActivityForSelection(selection);
    this.requestUpdate();
  }
  // ---------- group order ----------
  _isEditorGroupVisible(key, isEditorX2) {
    return editorGroupVisible(this._config, this._layoutSelectionKey(), key, isEditorX2);
  }
  _moveGroupByVisibleIndex(fromVisible, toVisible) {
    const isEditorX2 = this._isEditorX2();
    const next = moveVisibleGroup(
      groupOrderListForEditor(this._config, this._layoutSelectionKey()),
      (key) => this._isEditorGroupVisible(key, isEditorX2),
      fromVisible,
      toVisible
    );
    if (next) this._updateLayoutConfig({ group_order: next });
  }
  _moveGroupByKey(groupKey, delta) {
    const isEditorX2 = this._isEditorX2();
    const order = groupOrderListForEditor(this._config, this._layoutSelectionKey());
    const visibleOrder = order.filter(
      (key) => this._isEditorGroupVisible(key, isEditorX2)
    );
    const fromVisible = visibleOrder.indexOf(String(groupKey));
    if (fromVisible < 0) return;
    const toVisible = fromVisible + Number(delta);
    if (toVisible < 0 || toVisible >= visibleOrder.length) return;
    const toKey = visibleOrder[toVisible];
    const from = order.indexOf(String(groupKey));
    const to = order.indexOf(toKey);
    if (from < 0 || to < 0) return;
    const next = order.slice();
    const tmp = next[from];
    next[from] = next[to];
    next[to] = tmp;
    this._updateLayoutConfig({ group_order: next });
  }
  _resetGroupOrder() {
    this._config = resetEditorLayout(this._config, this._layoutSelectionKey());
    this._fireChanged();
    this.requestUpdate();
  }
  // ---------- render ----------
  render() {
    if (!this._hass) return A;
    const selection = this._layoutSelectionKey();
    const entityId = this._config?.entity;
    const remoteState = entityId && this._hass ? this._hass?.states?.[entityId] : null;
    const activities = remoteState ? editorActivitiesFromState(remoteState) : [];
    const deviceCapable = Boolean(remoteState) && this._isX1sIntegrationForEditor() && editorDevicesFromState(remoteState).length > 0;
    const deviceModeEnabled = this._deviceModeEnabled();
    const devices = deviceCapable && deviceModeEnabled ? editorDevicesFromState(remoteState) : [];
    const openDevice = openDeviceFromConfig(this._config);
    const initialViewOptions = [
      { value: OPEN_WITH_CURRENT, label: str().editor.openOnCurrentActivity },
      ...devices.map((device) => ({
        value: String(device.id),
        label: device.name
      }))
    ];
    const longPress = longPressSettings(this._config);
    const selectionOptions = [
      {
        value: "default",
        label: str().editor.defaultLayoutOption,
        kind: "default"
      },
      ...activities.map((activity) => ({
        value: String(activity.id),
        label: activity.name
      })),
      ...devices.length ? [
        {
          value: "device:default",
          label: str().editor.allDevicesOption,
          kind: "default"
        },
        ...devices.map((device) => ({
          value: `device:${device.id}`,
          label: device.name
        }))
      ] : []
    ];
    if (!selectionOptions.some((option) => option.value === selection)) {
      const deviceId = parseDeviceLayoutKey(selection);
      selectionOptions.push({
        value: selection,
        label: selection === "device:default" ? str().editor.allDevicesOption : deviceId != null ? str().card.deviceFallback(deviceId) : str().card.activityFallback(selection)
      });
    }
    const isEditorX2 = this._isEditorX2();
    const layoutCfg = layoutConfigForSelection(this._config, this._layoutSelectionKey());
    const order = groupOrderListForEditor(this._config, this._layoutSelectionKey());
    const visibleOrder = order.filter(
      (key) => this._isEditorGroupVisible(key, isEditorX2)
    );
    const sortableReady = Boolean(customElements.get("ha-sortable"));
    if (!sortableReady && !this._sortableDefinePending) {
      this._sortableDefinePending = true;
      void customElements.whenDefined("ha-sortable").then(() => {
        this._sortableDefinePending = false;
        this.requestUpdate();
      });
    }
    const shortcutDeviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
    let shortcutsStrip = A;
    let shortcutsPanel = A;
    if (shortcutDeviceId != null && devices.some((device) => Number(device.id) === shortcutDeviceId)) {
      this._ensureEditorKeymap(shortcutDeviceId);
      const keymap = this._editorKeymaps[String(shortcutDeviceId)];
      const stored = deviceShortcutsFromConfig(this._config, shortcutDeviceId);
      shortcutsStrip = renderShortcutsSlotStrip({
        slots: SHORTCUT_SLOTS.map((slot) => ({
          slot,
          icon: stored[slot]?.icon ?? null
        })),
        openSlot: this._shortcutOpenSlot,
        onToggleSlot: (slot) => this._toggleShortcutSlot(slot)
      });
      if (this._shortcutOpenSlot) {
        shortcutsPanel = renderShortcutsRowPanel({
          hass: this._hass,
          openSlot: this._shortcutOpenSlot,
          draftIcon: this._shortcutDraftIcon,
          draftCommandId: this._shortcutDraftCommand,
          commandsStatus: keymap?.status ?? "loading",
          commands: keymap?.commands ?? [],
          onDraftChanged: (icon, commandId) => this._onShortcutDraftChanged(icon, commandId),
          onReset: (slot) => this._resetShortcutSlot(slot)
        });
      }
    }
    const entityFormData = {
      entity: this._config.entity || ""
    };
    return b2`
      <div style="padding: 12px 0;">
        <ha-form
          .hass=${this._hass}
          .schema=${ENTITY_FORM_SCHEMA}
          .data=${entityFormData}
          .computeLabel=${computeEditorFieldLabel}
          @value-changed=${(ev) => {
      ev.stopPropagation();
      this._mergeFormValue(ev.detail.value);
    }}
        ></ha-form>
      </div>
      <div class="sb-general-wrap" style="padding: 0 0 12px 0;">
        ${renderGeneralOptionsSection({
      hass: this._hass,
      expanded: this._generalExpanded,
      onToggleExpanded: () => {
        this._generalExpanded = !this._generalExpanded;
        this.requestUpdate();
      },
      automationAssistEnabled: !!this._config.show_automation_assist,
      onSetAutomationAssist: (enabled) => this._setAutomationAssistEnabled(enabled),
      deviceMode: deviceCapable ? {
        enabled: deviceModeEnabled,
        openDevice: openDevice != null ? String(openDevice) : OPEN_WITH_CURRENT,
        options: initialViewOptions,
        onSetEnabled: (enabled) => this._setDeviceModeEnabled(enabled),
        onSetOpenDevice: (value) => this._onInitialViewChanged(value)
      } : null,
      longPress: {
        enabled: longPress.enabled,
        selected: longPressSelectedGroups(this._config),
        onSetEnabled: (enabled) => this._setLongPressEnabled(enabled),
        onSetSelected: (selected) => this._setLongPressGroups(selected)
      }
    })}
      </div>
      <div class="sb-styling-wrap" style="padding: 0 0 12px 0;">
        ${renderStylingOptionsSection({
      hass: this._hass,
      config: this._config,
      expanded: this._stylingExpanded,
      onToggleExpanded: () => {
        this._stylingExpanded = !this._stylingExpanded;
        this.requestUpdate();
      },
      onValueChanged: (value) => this._mergeFormValue(value)
    })}
      </div>
      <div class="sb-layout-wrap" style="padding: 0 0 12px 0;">
        ${renderGroupOrderSection({
      hass: this._hass,
      expanded: this._layoutExpanded,
      selection: this._layoutSelectionKey(),
      selectionOptions,
      selectionNote: layoutSelectionNote(this._config, this._layoutSelectionKey()),
      visibleOrder,
      isEditorX2,
      asRows: mfAsRowsForEditor(this._config, this._layoutSelectionKey()),
      visibleRows: mfRowVisibleRowsForEditor(this._config, this._layoutSelectionKey()),
      sortableReady,
      macroEnabled: macrosButtonEnabled(layoutCfg),
      favoritesEnabled: favoritesButtonEnabled(layoutCfg),
      volumeEnabled: volumeGroupEnabled(layoutCfg),
      channelEnabled: channelGroupEnabled(layoutCfg),
      mediaEnabled: mediaGroupEnabled(layoutCfg),
      dvrEnabled: dvrGroupEnabled(layoutCfg),
      // Positive integration check: an undetected entity gets no switch.
      showNumpadSwitch: isEditorX2 && (this._isX1sIntegrationForEditor() || this._isHubIntegrationForEditor()),
      numpadEnabled: numpadEnabledForEditor(this._config, this._layoutSelectionKey()),
      touchpadEnabled: touchpadEnabledForEditor(this._config, this._layoutSelectionKey()),
      isDeviceSelection: isDeviceLayoutKey(this._layoutSelectionKey()),
      shortcutsStrip,
      shortcutsPanel,
      commandsEnabled: commandsEnabled(this._config, this._layoutSelectionKey()),
      powerEnabled: powerEnabled(this._config, this._layoutSelectionKey()),
      showDeviceModeSwitch: devices.length > 0,
      deviceModeEnabled: deviceToggleEnabledForEditor(
        this._config,
        this._layoutSelectionKey()
      ),
      isGroupEnabled: (key) => isGroupEnabled(this._config, this._layoutSelectionKey(), key),
      groupLabel: (key) => groupLabel(key),
      onToggleExpanded: () => {
        this._layoutExpanded = !this._layoutExpanded;
        this.requestUpdate();
      },
      onSelectLayout: (value) => this._onSelectLayout(value),
      onSetMacro: (v3) => this._updateLayoutConfig(macroTogglePatch(v3)),
      onSetFavorites: (v3) => this._updateLayoutConfig(favoritesTogglePatch(v3)),
      onSetCommands: (v3) => this._updateLayoutConfig(commandsTogglePatch(v3)),
      onSetPower: (v3) => this._updateLayoutConfig(powerTogglePatch(v3)),
      onSetDeviceMode: (v3) => this._updateLayoutConfig(deviceTogglePatch(v3)),
      onSetVolume: (v3) => this._updateLayoutConfig(volumeTogglePatch(v3)),
      onSetChannel: (v3) => this._updateLayoutConfig(channelTogglePatch(v3)),
      onSetMedia: (v3) => {
        const patch = groupEnabledPatch("media", v3);
        if (patch) this._updateLayoutConfig(patch);
      },
      onSetDvr: (v3) => this._updateLayoutConfig(dvrTogglePatch(v3)),
      onSetNumpad: (v3) => this._updateLayoutConfig(numpadTogglePatch(v3)),
      onSetTouchpad: (v3) => this._updateLayoutConfig(touchpadTogglePatch(v3)),
      onSetGroupEnabled: (key, v3) => {
        const patch = groupEnabledPatch(key, v3);
        if (patch) this._updateLayoutConfig(patch);
      },
      rowMenuKey: this._rowMenuKey,
      onToggleRowMenu: (key) => this._toggleRowMenu(key),
      // Names resolve from the `devices` attribute: our integration with
      // the persistent cache on, like every other device-aware feature.
      favoriteDeviceNamesAvailable: deviceCapable,
      favoriteDeviceNames: favoriteDeviceNamesForEditor(
        this._config,
        this._layoutSelectionKey()
      ),
      onSetFavoriteDeviceNames: (v3) => this._updateLayoutConfig(favoriteDeviceNamesPatch(v3)),
      onSetMfAsRows: (v3) => this._setMfAsRows(v3),
      onSetMfRowVisibleRows: (v3) => this._updateLayoutConfig(mfRowVisibleRowsPatch(v3)),
      onMoveGroupByKey: (key, delta) => this._moveGroupByKey(key, delta),
      onMoveGroupByVisibleIndex: (from, to) => this._moveGroupByVisibleIndex(from, to),
      onResetGroupOrder: () => this._resetGroupOrder()
    })}
      </div>
    `;
  }
};
SofabatonRemoteCardEditor.styles = r(REMOTE_CARD_EDITOR_CSS);

// node_modules/lit-html/directives/repeat.js
var u5 = (e6, s7, t5) => {
  const r6 = /* @__PURE__ */ new Map();
  for (let l4 = s7; l4 <= t5; l4++) r6.set(e6[l4], l4);
  return r6;
};
var c6 = e4(class extends i6 {
  constructor(e6) {
    if (super(e6), e6.type !== t4.CHILD) throw Error("repeat() can only be used in text expressions");
  }
  dt(e6, s7, t5) {
    let r6;
    void 0 === t5 ? t5 = s7 : void 0 !== s7 && (r6 = s7);
    const l4 = [], o8 = [];
    let i7 = 0;
    for (const s8 of e6) l4[i7] = r6 ? r6(s8, i7) : i7, o8[i7] = t5(s8, i7), i7++;
    return { values: o8, keys: l4 };
  }
  render(e6, s7, t5) {
    return this.dt(e6, s7, t5).values;
  }
  update(s7, [t5, r6, c7]) {
    const d3 = M2(s7), { values: p4, keys: a4 } = this.dt(t5, r6, c7);
    if (!Array.isArray(d3)) return this.ut = a4, p4;
    const h6 = this.ut ?? (this.ut = []), v3 = [];
    let m3, y3, x2 = 0, j2 = d3.length - 1, k2 = 0, w2 = p4.length - 1;
    for (; x2 <= j2 && k2 <= w2; ) if (null === d3[x2]) x2++;
    else if (null === d3[j2]) j2--;
    else if (h6[x2] === a4[k2]) v3[k2] = u4(d3[x2], p4[k2]), x2++, k2++;
    else if (h6[j2] === a4[w2]) v3[w2] = u4(d3[j2], p4[w2]), j2--, w2--;
    else if (h6[x2] === a4[w2]) v3[w2] = u4(d3[x2], p4[w2]), v2(s7, v3[w2 + 1], d3[x2]), x2++, w2--;
    else if (h6[j2] === a4[k2]) v3[k2] = u4(d3[j2], p4[k2]), v2(s7, d3[x2], d3[j2]), j2--, k2++;
    else if (void 0 === m3 && (m3 = u5(a4, k2, w2), y3 = u5(h6, x2, j2)), m3.has(h6[x2])) if (m3.has(h6[j2])) {
      const e6 = y3.get(a4[k2]), t6 = void 0 !== e6 ? d3[e6] : null;
      if (null === t6) {
        const e7 = v2(s7, d3[x2]);
        u4(e7, p4[k2]), v3[k2] = e7;
      } else v3[k2] = u4(t6, p4[k2]), v2(s7, d3[x2], t6), d3[e6] = null;
      k2++;
    } else h3(d3[j2]), j2--;
    else h3(d3[x2]), x2++;
    for (; k2 <= w2; ) {
      const e6 = v2(s7, v3[w2 + 1]);
      u4(e6, p4[k2]), v3[k2++] = e6;
    }
    for (; x2 <= j2; ) {
      const e6 = d3[x2++];
      null !== e6 && h3(e6);
    }
    return this.ut = a4, p3(s7, v3), E;
  }
});

// remote-card/src/remote-card-ui-helpers.ts
function automationAssistLabelForKey(key, label) {
  const trimmed = String(label ?? "").trim();
  if (trimmed) return trimmed;
  const fallback = str().keys[String(key ?? "").toLowerCase()];
  if (fallback) return fallback;
  if (!key) return str().assist.buttonFallback;
  return String(key).replace(/[_-]+/g, " ").replace(/\b\w/g, (c7) => c7.toUpperCase());
}
function rgbToCss(rgb) {
  if (Array.isArray(rgb) && rgb.length >= 3) {
    const r6 = Number(rgb[0]);
    const g2 = Number(rgb[1]);
    const b3 = Number(rgb[2]);
    if ([r6, g2, b3].some((n7) => Number.isNaN(n7))) return "";
    return `rgb(${r6}, ${g2}, ${b3})`;
  }
  if (rgb && typeof rgb === "object" && rgb.r != null && rgb.g != null && rgb.b != null) {
    const r6 = Number(rgb.r);
    const g2 = Number(rgb.g);
    const b3 = Number(rgb.b);
    if ([r6, g2, b3].some((n7) => Number.isNaN(n7))) return "";
    return `rgb(${r6}, ${g2}, ${b3})`;
  }
  return "";
}

// remote-card/src/remote-card-runtime-display.ts
function midModeState({
  showVolume,
  showChannel,
  isX2
}) {
  const midMode = showVolume && showChannel ? "dual" : showVolume ? "volume" : showChannel ? "channel" : "off";
  return {
    midMode,
    classMap: {
      "mid--dual": midMode === "dual",
      "mid--volume": midMode === "volume",
      "mid--channel": midMode === "channel",
      "mid--x2": isX2,
      "mid--x1": !isX2
    }
  };
}
function mediaModeState({
  isX2,
  showMedia,
  showDvr
}) {
  const mediaMode = isX2 ? showMedia && showDvr ? "both" : showMedia ? "play" : showDvr ? "dvr" : "off" : showMedia || showDvr ? "play" : "off";
  return {
    mediaMode,
    classMap: {
      "media--play": mediaMode === "play",
      "media--dvr": mediaMode === "dvr",
      "media--both": mediaMode === "both",
      "media--x2": isX2,
      "media--x1": !isX2
    }
  };
}
function runtimeButtonVisibility({
  isX2,
  showVolume,
  showChannel,
  showMedia,
  showDvr
}) {
  const showPause = showDvr || !isX2 && showMedia;
  return {
    volup: showVolume,
    voldn: showVolume,
    mute: showVolume,
    guide: isX2 && showChannel,
    chup: showChannel,
    chdn: showChannel,
    rew: showMedia,
    play: showMedia && isX2,
    fwd: showMedia,
    dvr: isX2 && showDvr,
    pause: showPause,
    exit: isX2 && showDvr
  };
}
function macroFavoriteDisplayState({
  editMode,
  showMacrosButton,
  showFavoritesButton,
  macros,
  favorites,
  customFavorites,
  disableAllButtons
}) {
  const showMF = showMacrosButton || showFavoritesButton;
  const visibleCount = (showMacrosButton ? 1 : 0) + (showFavoritesButton ? 1 : 0);
  const macrosEnabled = editMode ? true : macros.length > 0;
  const favoritesEnabled = editMode ? true : favorites.length + customFavorites.length > 0;
  return {
    showMF,
    visibleCount,
    macrosDisabled: disableAllButtons || !macrosEnabled,
    favoritesDisabled: disableAllButtons || !favoritesEnabled
  };
}

// remote-card/src/remote-card-drawer-display.ts
function drawerVisibilityState({
  activeDrawer,
  showMacrosButton,
  showFavoritesButton,
  editMode,
  macros,
  favorites,
  customFavorites,
  disableAllButtons
}) {
  const display = macroFavoriteDisplayState({
    editMode,
    showMacrosButton,
    showFavoritesButton,
    macros,
    favorites,
    customFavorites,
    disableAllButtons
  });
  let nextActiveDrawer = activeDrawer;
  if (!display.showMF && nextActiveDrawer) nextActiveDrawer = null;
  if (nextActiveDrawer === "macros" && !showMacrosButton) nextActiveDrawer = null;
  if (nextActiveDrawer === "favorites" && !showFavoritesButton) nextActiveDrawer = null;
  return {
    ...display,
    nextActiveDrawer,
    closedByVisibility: Boolean(activeDrawer && !nextActiveDrawer)
  };
}

// remote-card/src/remote-card-gestures.ts
function createPrimaryActionGate() {
  return { ts: 0, pointerId: null, type: null };
}
function primaryActionGateAllows(gate, ev, now) {
  const pid = ev && typeof ev.pointerId === "number" ? ev.pointerId : null;
  const etype = ev?.type || null;
  const delta = now - gate.ts;
  if (delta < 450) {
    return false;
  }
  if (delta < 1200 && (gate.type === "pointerup" || gate.type === "touchend") && (etype === "click" || etype === "ha-click" || etype === "tap")) {
    return false;
  }
  gate.ts = now;
  gate.pointerId = pid;
  gate.type = etype;
  return true;
}
function attachPrimaryAction(els, fn, options = {}) {
  const targets = (Array.isArray(els) ? els : [els]).filter(
    (el) => Boolean(el)
  );
  const gate = createPrimaryActionGate();
  const wrapped = (ev, gateType = ev.type) => {
    if (!primaryActionGateAllows(gate, { type: gateType, pointerId: ev.pointerId }, Date.now())) return;
    if (typeof ev.preventDefault === "function") ev.preventDefault();
    if (typeof ev.stopPropagation === "function") ev.stopPropagation();
    if (typeof ev.stopImmediatePropagation === "function")
      ev.stopImmediatePropagation();
    try {
      options.fireHaptic?.();
      fn(ev);
    } catch (e6) {
    }
  };
  const keyboardClick = (ev) => {
    if (ev.detail !== 0) return;
    wrapped(ev, "keyboard");
  };
  const keyboardKey = (ev) => {
    const key = ev.key;
    if (key !== "Enter" && key !== " ") return;
    const host = ev.currentTarget;
    if (ev.target !== host || host?.getAttribute("role") !== "button") return;
    wrapped(ev, "keyboard");
  };
  const hasPointer = typeof window !== "undefined" && "PointerEvent" in window;
  for (const el of targets) {
    el.addEventListener("keydown", keyboardKey);
    if (hasPointer) {
      el.addEventListener("pointerup", (ev) => wrapped(ev), {
        capture: true,
        passive: false
      });
      el.addEventListener("click", keyboardClick);
    } else {
      el.addEventListener("touchend", (ev) => wrapped(ev), {
        capture: true,
        passive: false
      });
      el.addEventListener("click", (ev) => wrapped(ev), { capture: true });
    }
    el.addEventListener("ha-click", (ev) => wrapped(ev), { capture: true });
  }
}
var DRAWER_MAX_HEIGHT = 350;
var DRAWER_DIRECTION_RESET_MS = 260;
function drawerDesiredHeight(scrollHeight, maxHeight = DRAWER_MAX_HEIGHT) {
  return Math.min(scrollHeight || 0, maxHeight) + 8;
}
function drawerDirection(input) {
  const { desired, rowTop, rowBottom, cardTop, cardBottom, viewportHeight } = input;
  if (cardTop == null || cardBottom == null) {
    const spaceBelow = viewportHeight - rowBottom;
    const spaceAbove = rowTop;
    const shouldOpenUp = spaceBelow < desired && spaceAbove > spaceBelow;
    return shouldOpenUp ? "up" : "down";
  }
  const spaceBelowInCard = cardBottom - rowBottom;
  const spaceAboveInCard = rowTop - cardTop;
  const overlapDown = Math.max(0, Math.min(desired, spaceBelowInCard));
  const overlapUp = Math.max(0, Math.min(desired, spaceAboveInCard));
  return overlapUp > overlapDown ? "up" : "down";
}
function commandsOverlayMaxHeight({
  up,
  rowTop,
  rowBottom,
  cardTop,
  cardBottom,
  viewportHeight
}) {
  const available = up ? rowTop - (cardTop ?? 0) : (cardBottom ?? viewportHeight) - rowBottom;
  return Math.max(Math.min(120, Math.floor(available)), Math.floor(available - 12));
}
function layeringZIndexes(menuOpen, drawerOpen) {
  if (menuOpen) {
    return { activity: "10", drawer: drawerOpen ? "9" : "2" };
  }
  if (drawerOpen) {
    return { activity: "2", drawer: "10" };
  }
  return { activity: "3", drawer: "2" };
}
var HOLD_REPEAT_DELAY_MS = 400;
var HOLD_REPEAT_INTERVAL_MS = 250;
var HOLD_REPEAT_EVENT_TYPE = "sb-hold-repeat";
function holdRepeatIndexOf(ev) {
  if (!ev || ev.type !== HOLD_REPEAT_EVENT_TYPE) return 0;
  const detail = ev.detail;
  const index = typeof detail === "number" ? detail : Number(detail);
  return Number.isFinite(index) && index > 0 ? index : 0;
}
var HoldRepeatTimer = class {
  constructor(fire, options = {}) {
    this.delayHandle = null;
    this.intervalHandle = null;
    this.repeats = 0;
    this.fired = false;
    this.fire = fire;
    this.delayMs = options.delayMs ?? HOLD_REPEAT_DELAY_MS;
    this.intervalMs = options.intervalMs ?? HOLD_REPEAT_INTERVAL_MS;
    this.timers = {
      setTimeout: options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimeout: options.clearTimeout ?? ((h6) => clearTimeout(h6)),
      setInterval: options.setInterval ?? ((fn, ms) => setInterval(fn, ms)),
      clearInterval: options.clearInterval ?? ((h6) => clearInterval(h6))
    };
  }
  /** True while a hold is armed or repeating. */
  get active() {
    return this.delayHandle != null || this.intervalHandle != null;
  }
  /** Repeats fired during the current/last hold. */
  get repeatCount() {
    return this.repeats;
  }
  start() {
    this.clearTimers();
    this.fired = false;
    this.repeats = 0;
    this.delayHandle = this.timers.setTimeout(() => {
      this.delayHandle = null;
      this.tick();
      this.intervalHandle = this.timers.setInterval(() => this.tick(), this.intervalMs);
    }, this.delayMs);
  }
  /** Stop repeating. Returns whether this hold fired at least once. */
  stop() {
    this.clearTimers();
    return this.fired;
  }
  /**
   * Read-and-clear the "a repeat fired" memory. The release tap that follows
   * a hold calls this and skips its own send when it returns true.
   */
  consumeFired() {
    const fired = this.fired;
    this.fired = false;
    return fired;
  }
  tick() {
    this.fired = true;
    this.repeats += 1;
    try {
      this.fire(this.repeats);
    } catch (e6) {
    }
  }
  clearTimers() {
    if (this.delayHandle != null) {
      this.timers.clearTimeout(this.delayHandle);
      this.delayHandle = null;
    }
    if (this.intervalHandle != null) {
      this.timers.clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }
};
var LONG_PRESS_HOLD_MS = 500;
var LONG_PRESS_EVENT_TYPE = "sb-long-press";
function isLongPressEvent(ev) {
  return Boolean(ev && ev.type === LONG_PRESS_EVENT_TYPE);
}
var LongPressTimer = class {
  constructor(fire, options = {}) {
    this.delayHandle = null;
    this.fired = false;
    this.fire = fire;
    this.delayMs = options.delayMs ?? LONG_PRESS_HOLD_MS;
    this.timers = {
      setTimeout: options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimeout: options.clearTimeout ?? ((h6) => clearTimeout(h6))
    };
  }
  /** True while a hold is armed (the fire has not happened or been cancelled). */
  get active() {
    return this.delayHandle != null;
  }
  start() {
    this.clearTimer();
    this.fired = false;
    this.delayHandle = this.timers.setTimeout(() => {
      this.delayHandle = null;
      this.fired = true;
      try {
        this.fire();
      } catch (e6) {
      }
    }, this.delayMs);
  }
  /** Cancel a pending hold. Returns whether this hold already fired. */
  stop() {
    this.clearTimer();
    return this.fired;
  }
  /**
   * Read-and-clear the "the hold fired" memory. The release tap that follows
   * a fired hold calls this and skips its own send when it returns true.
   */
  consumeFired() {
    const fired = this.fired;
    this.fired = false;
    return fired;
  }
  clearTimer() {
    if (this.delayHandle != null) {
      this.timers.clearTimeout(this.delayHandle);
      this.delayHandle = null;
    }
  }
};

// remote-card/src/sidebar/sidebar-touchpad.ts
var TOUCHPAD_FACE_STORAGE_KEY = "sofabaton_x1s:sidebar:face";
function readTouchpadFace() {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(TOUCHPAD_FACE_STORAGE_KEY) === "touch";
  } catch {
    return false;
  }
}
function writeTouchpadFace(touch) {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(TOUCHPAD_FACE_STORAGE_KEY, touch ? "touch" : "wheel");
  } catch {
  }
}
var COARSE_POINTER_QUERY = "(any-pointer: coarse)";
function deviceHasTouch(signals) {
  const points = Number(signals.maxTouchPoints);
  return Number.isFinite(points) && points > 0 || signals.anyCoarsePointer === true;
}
var TOUCHPAD_SWIPE_SHARE = 0.1;
var TOUCHPAD_SWIPE_MIN_PX = 24;
var TOUCHPAD_SWIPE_MAX_PX = 48;
function touchpadSwipeThreshold(padSize) {
  const share = Number.isFinite(padSize) && padSize > 0 ? padSize * TOUCHPAD_SWIPE_SHARE : 0;
  return Math.min(TOUCHPAD_SWIPE_MAX_PX, Math.max(TOUCHPAD_SWIPE_MIN_PX, share));
}
function swipeDirection(dx, dy, threshold) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < threshold) return null;
  if (ax >= ay) return dx > 0 ? "right" : "left";
  return dy > 0 ? "down" : "up";
}
var TouchpadGesture = class {
  constructor(handlers, timers = {}) {
    this.handlers = handlers;
    this.timers = timers;
    this.start = null;
    this.threshold = TOUCHPAD_SWIPE_MIN_PX;
    this.direction = null;
    this.repeat = null;
    this.long = null;
    this.longFired = false;
  }
  /** True from a touch down to its end. */
  get active() {
    return this.start != null;
  }
  down(at, threshold) {
    this.stop();
    this.start = { x: at.x, y: at.y };
    this.threshold = threshold > 0 ? threshold : TOUCHPAD_SWIPE_MIN_PX;
    this.direction = null;
    this.longFired = false;
    if (this.handlers.hasOkLongPress() && this.handlers.canSend("ok")) {
      const from = this.start;
      this.long = new LongPressTimer(() => {
        this.longFired = true;
        this.handlers.haptic();
        this.handlers.onOkLongPress(from);
      }, this.timers.longPress);
      this.long.start();
    }
  }
  move(at) {
    const start = this.start;
    if (!start || this.direction || this.longFired) return;
    const direction = swipeDirection(at.x - start.x, at.y - start.y, this.threshold);
    if (!direction) return;
    this.direction = direction;
    this.long?.stop();
    this.long = null;
    if (!this.handlers.canSend(direction)) return;
    const point = { x: at.x, y: at.y };
    this.handlers.onActiveDirection(direction);
    this.handlers.haptic();
    this.handlers.onDirection(direction, point, 0);
    if (this.handlers.repeats && !this.handlers.repeats(direction)) return;
    this.repeat = new HoldRepeatTimer((index) => {
      if (index === 1) this.handlers.haptic();
      this.handlers.onDirection(direction, point, index);
    }, this.timers.repeat);
    this.repeat.start();
  }
  /** The touch lifted: a tap is OK unless the touch swiped or long-pressed. */
  up() {
    const start = this.start;
    if (!start) return;
    const swiped = this.direction != null;
    const longFired = this.stop();
    if (swiped || longFired) return;
    if (!this.handlers.canSend("ok")) return;
    this.handlers.haptic();
    this.handlers.onOk(start);
  }
  /** The touch was taken away (cancel, lost capture): nothing more is sent. */
  cancel() {
    this.stop();
  }
  /** Ends the touch and its timers. Returns whether the long press fired. */
  stop() {
    const hadTouch = this.start != null;
    this.repeat?.stop();
    this.repeat = null;
    if (this.long?.stop()) this.longFired = true;
    this.long = null;
    const longFired = this.longFired;
    this.start = null;
    this.direction = null;
    this.longFired = false;
    if (hadTouch) this.handlers.onActiveDirection(null);
    return longFired;
  }
};

// remote-card/src/remote-card-state.ts
function hasOwn(obj, key) {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}
function currentActivityIdFromRemote(remoteState) {
  const activityId = remoteState?.attributes?.current_activity_id;
  if (activityId != null) return Number(activityId);
  return null;
}
function appearanceOf(source) {
  return {
    ...Number.isInteger(source?.icon) ? { icon: Number(source.icon) } : {},
    ...Number.isInteger(source?.color_id) ? { color_id: Number(source.color_id) } : {}
  };
}
function normalizeActivities(source) {
  return (Array.isArray(source) ? source : []).map((activity) => ({
    id: Number(activity?.id),
    name: String(activity?.name ?? ""),
    state: String(activity?.state ?? ""),
    ...appearanceOf(activity)
  })).filter((activity) => Number.isFinite(activity.id) && activity.name);
}
function activitiesFromRemote(remoteState, isHubIntegration, hubActivitiesCache) {
  const list = remoteState?.attributes?.activities;
  const source = Array.isArray(list) && list.length ? list : isHubIntegration && Array.isArray(hubActivitiesCache) ? hubActivitiesCache : [];
  return {
    activities: normalizeActivities(source),
    nextHubActivitiesCache: isHubIntegration && Array.isArray(list) && list.length ? list : hubActivitiesCache
  };
}
function devicesFromRemote(remoteState) {
  const list = remoteState?.attributes?.devices;
  return (Array.isArray(list) ? list : []).map((device) => ({
    id: Number(device?.id),
    name: String(device?.name ?? ""),
    device_class: device?.device_class != null ? String(device.device_class) : void 0,
    ...appearanceOf(device)
  })).filter((device) => Number.isFinite(device.id) && device.name);
}
function deviceNameForId(devices, deviceId) {
  if (deviceId == null) return "";
  const id = Number(deviceId);
  if (!Number.isFinite(id)) return "";
  const match = Array.isArray(devices) ? devices.find((device) => device.id === id) : null;
  return match?.name || "";
}
function activityNameForId(activities, activityId) {
  if (activityId == null) return "";
  const id = Number(activityId);
  if (!Number.isFinite(id)) return "";
  const match = Array.isArray(activities) ? activities.find((activity) => activity.id === id) : null;
  return match?.name || "";
}
function currentActivityLabelFromRemote(remoteState, activities) {
  const remoteActivity = remoteState?.attributes?.current_activity;
  if (remoteActivity) return String(remoteActivity);
  const activityId = currentActivityIdFromRemote(remoteState);
  return activityNameForId(activities, activityId);
}
function previewSelection(editMode, previewActivity, activities) {
  if (!editMode) return null;
  const selection = previewActivity;
  if (selection == null || selection === "") {
    return {
      activityId: null,
      label: str().card.defaultLayout,
      poweredOff: false
    };
  }
  if (selection === "powered_off") {
    return {
      activityId: null,
      label: str().card.poweredOff,
      poweredOff: true
    };
  }
  if (typeof selection === "string" && selection.startsWith("device:")) {
    const rest = selection.slice("device:".length);
    if (rest === "default") {
      return {
        activityId: null,
        label: str().card.allDevicesLayout,
        poweredOff: false,
        mode: "device",
        deviceId: null
      };
    }
    const deviceId = Number(rest);
    if (!Number.isFinite(deviceId)) return null;
    return {
      activityId: null,
      label: "",
      poweredOff: false,
      mode: "device",
      deviceId
    };
  }
  const id = Number(selection);
  if (!Number.isFinite(id)) return null;
  return {
    activityId: id,
    label: activityNameForId(activities, id),
    poweredOff: false
  };
}
function isPoweredOffLabel(state) {
  const s7 = String(state || "").trim().toLowerCase();
  return POWERED_OFF_LABELS.has(s7) || isLocalizedPoweredOffLabel(s7);
}
function isActivityOn(activityId, activities, currentActivityLabel) {
  if (activityId == null) return false;
  const id = Number(activityId);
  if (!Number.isFinite(id)) return false;
  const match = Array.isArray(activities) ? activities.find((activity) => Number(activity?.id) === id) : null;
  if (match && match.state != null && String(match.state).trim() !== "") {
    const s7 = String(match.state).trim().toLowerCase();
    return !isPoweredOffLabel(s7) && s7 !== "off";
  }
  return Boolean(currentActivityLabel) && !isPoweredOffLabel(currentActivityLabel);
}
function enabledButtonsSignature(raw) {
  if (!Array.isArray(raw)) return String(raw ?? "");
  return `${raw.length}:${raw.map((entry) => String(entry ?? "")).join(",")}`;
}
function resolveHubActivityData({
  isHubIntegration,
  activityId,
  assignedKeys,
  macroKeys,
  favoriteKeys,
  hubAssignedKeysCache,
  hubMacrosCache,
  hubFavoritesCache
}) {
  const nextAssignedCache = { ...hubAssignedKeysCache || {} };
  const nextMacrosCache = { ...hubMacrosCache || {} };
  const nextFavoritesCache = { ...hubFavoritesCache || {} };
  const actKey = activityId != null ? String(activityId) : null;
  const assignedMap = assignedKeys && typeof assignedKeys === "object" ? assignedKeys : null;
  const macroMap = macroKeys && typeof macroKeys === "object" ? macroKeys : null;
  const favoriteMap = favoriteKeys && typeof favoriteKeys === "object" ? favoriteKeys : null;
  if (isHubIntegration && actKey != null) {
    if (assignedMap && (hasOwn(assignedMap, actKey) || hasOwn(assignedMap, activityId))) {
      const v3 = assignedMap[actKey] ?? assignedMap[activityId];
      nextAssignedCache[actKey] = Array.isArray(v3) ? v3 : [];
    }
    if (macroMap && (hasOwn(macroMap, actKey) || hasOwn(macroMap, activityId))) {
      const v3 = macroMap[actKey] ?? macroMap[activityId];
      nextMacrosCache[actKey] = Array.isArray(v3) ? v3 : [];
    }
    if (favoriteMap && (hasOwn(favoriteMap, actKey) || hasOwn(favoriteMap, activityId))) {
      const v3 = favoriteMap[actKey] ?? favoriteMap[activityId];
      nextFavoritesCache[actKey] = Array.isArray(v3) ? v3 : [];
    }
  }
  const macros = macroMap && actKey != null && (hasOwn(macroMap, actKey) || hasOwn(macroMap, activityId)) ? macroMap[actKey] ?? macroMap[activityId] ?? [] : isHubIntegration && actKey != null ? nextMacrosCache[actKey] ?? [] : [];
  const favorites = favoriteMap && actKey != null && (hasOwn(favoriteMap, actKey) || hasOwn(favoriteMap, activityId)) ? favoriteMap[actKey] ?? favoriteMap[activityId] ?? [] : isHubIntegration && actKey != null ? nextFavoritesCache[actKey] ?? [] : [];
  const rawAssignedKeys = assignedMap && actKey != null && (hasOwn(assignedMap, actKey) || hasOwn(assignedMap, activityId)) ? assignedMap[actKey] ?? assignedMap[activityId] ?? null : isHubIntegration && actKey != null ? nextAssignedCache[actKey] ?? null : null;
  return {
    actKey,
    assignedMap,
    macroMap,
    favoriteMap,
    hubAssignedKeysCache: nextAssignedCache,
    hubMacrosCache: nextMacrosCache,
    hubFavoritesCache: nextFavoritesCache,
    macros,
    favorites,
    rawAssignedKeys
  };
}

// remote-card/src/remote-card-activity-state.ts
function buildActivitySelectState({
  editMode,
  preview,
  activities,
  currentActivityLabel,
  pendingActivity,
  pendingExpired
}) {
  const options = [
    ...editMode ? [str().card.defaultLayout] : [],
    str().card.poweredOff,
    ...activities.map((activity) => activity.name)
  ];
  const previewLabel = preview ? preview.poweredOff ? str().card.poweredOff : preview.label || str().card.activityFallback(preview.activityId) : null;
  if (previewLabel && !options.includes(previewLabel)) {
    options.push(previewLabel);
  }
  const current = previewLabel || currentActivityLabel || str().card.poweredOff;
  const poweredOff = preview ? preview.poweredOff : isPoweredOffLabel(current);
  const resolvedValue = pendingActivity && !pendingExpired && pendingActivity !== current ? pendingActivity : current;
  const disabled = editMode || (preview ? true : options.length <= 1);
  return {
    options,
    previewLabel,
    current,
    poweredOff,
    resolvedValue,
    disabled,
    clearPending: Boolean(pendingActivity && (pendingExpired || current === pendingActivity))
  };
}
function buildDeviceSelectState({
  editMode,
  preview,
  devices,
  currentDeviceId
}) {
  const options = [
    { value: "", label: str().card.selectDevice },
    ...devices.map((device) => ({
      value: String(device.id),
      label: device.name
    }))
  ];
  let resolvedValue = currentDeviceId != null ? String(currentDeviceId) : "";
  if (editMode && preview?.mode === "device") {
    if (preview.deviceId == null) {
      options.push({ value: "device:default", label: str().card.allDevicesLayout });
      resolvedValue = "device:default";
    } else {
      resolvedValue = String(preview.deviceId);
      if (!options.some((option) => option.value === resolvedValue)) {
        options.push({
          value: resolvedValue,
          label: str().card.deviceFallback(preview.deviceId)
        });
      }
    }
  }
  return {
    options,
    resolvedValue,
    disabled: editMode
  };
}
function noActivitiesWarning(isUnavailable, activitiesLength, loadState) {
  if (!isUnavailable && activitiesLength === 0 && loadState !== "loading") {
    return str().card.noActivitiesWarning;
  }
  return "";
}

// remote-card/src/remote-card-hub.ts
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function initHubRuntimeState(requestSeen, queue) {
  return {
    requestSeen: requestSeen || {},
    queue: Array.isArray(queue) ? queue : []
  };
}
function markHubRequested(requestSeen, key) {
  if (!key) return requestSeen;
  requestSeen[key] = true;
  return requestSeen;
}
function wasHubRequested(requestSeen, key) {
  return Boolean(key && requestSeen[key]);
}
function enqueueHubCommand(queue, list, { priority = false, gapMs = 150 } = {}) {
  const item = { list, gapMs: Number(gapMs) };
  if (priority) {
    queue.unshift(item);
  } else {
    queue.push(item);
  }
  return queue;
}
function throttleHubRequest(cache, key, minIntervalMs = 3e3, now = Date.now()) {
  const last = cache[key] || 0;
  if (now - last < minIntervalMs) return false;
  cache[key] = now;
  return true;
}
function basicDataRequestKey(entityId) {
  return `req:basic:${entityId}`;
}
function requestBasicDataCommand() {
  return ["type:request_basic_data"];
}
function requestAssignedKeysCommand(activityId) {
  if (activityId == null) return null;
  return ["type:request_assigned_keys", `activity_id:${Number(activityId)}`];
}
function requestFavoriteKeysCommand(activityId) {
  if (activityId == null) return null;
  return ["type:request_favorite_keys", `activity_id:${Number(activityId)}`];
}
function requestMacroKeysCommand(activityId) {
  if (activityId == null) return null;
  return ["type:request_macro_keys", `activity_id:${Number(activityId)}`];
}
function startActivityCommand(activityId) {
  if (activityId == null) return null;
  return ["type:start_activity", `activity_id:${Number(activityId)}`];
}
function stopActivityCommand(activityId) {
  if (activityId == null) return null;
  return ["type:stop_activity", `activity_id:${Number(activityId)}`];
}

// remote-card/src/remote-card-actions.ts
function hubAssignedKeyCommand(activityId, commandId) {
  const activity = Number(activityId);
  const key = Number(commandId);
  if (!Number.isFinite(activity) || !Number.isFinite(key)) return null;
  return [
    "type:send_assigned_key",
    `activity_id:${activity}`,
    `key_id:${key}`
  ];
}
function hubMacroKeyCommand(activityId, commandId) {
  const activity = Number(activityId);
  const key = Number(commandId);
  if (!Number.isFinite(activity) || !Number.isFinite(key)) return null;
  return [
    "type:send_macro_key",
    `activity_id:${activity}`,
    `key_id:${key}`
  ];
}
function hubFavoriteKeyCommand(deviceId, commandId) {
  const device = Number(deviceId);
  const key = Number(commandId);
  if (!Number.isFinite(device) || !Number.isFinite(key)) return null;
  return [
    "type:send_favorite_key",
    `device_id:${device}`,
    `key_id:${key}`
  ];
}
function remoteSendCommandData(entityId, commandId, deviceId) {
  const command = Number(commandId);
  const device = Number(deviceId);
  if (!entityId || !Number.isFinite(command) || !Number.isFinite(device)) return null;
  return {
    entity_id: entityId,
    command,
    device
  };
}

// remote-card/src/remote-card-editor-helpers.ts
function normalizeCustomFavorite(item, idx = 0) {
  if (!item || typeof item !== "object") return null;
  const name = String(item.name ?? item.label ?? "").trim();
  if (!name) return null;
  const icon = item.icon != null && String(item.icon).trim() ? String(item.icon).trim() : null;
  const action = item.action && typeof item.action === "object" ? item.action : item.tap_action && typeof item.tap_action === "object" ? item.tap_action : null;
  const rawCmd = item.command_id ?? item.key_id ?? item.command ?? item.key ?? item.id ?? null;
  const rawDev = item.device_id ?? item.activity_id ?? item.device ?? item.activity ?? null;
  const cmd = rawCmd != null ? Number(rawCmd) : null;
  const dev = rawDev != null ? Number(rawDev) : null;
  const hasIds = Number.isFinite(cmd) && (rawDev == null || Number.isFinite(dev));
  const hasAction = !!(action && (action.action || action.service || action.perform_action || action.navigation_path || action.url_path));
  if (!hasIds && !hasAction) return null;
  return {
    __custom: true,
    name,
    icon,
    action: hasAction ? action : null,
    command_id: Number.isFinite(cmd) ? cmd : null,
    device_id: Number.isFinite(dev) ? dev : null,
    _idx: idx,
    _raw: item
  };
}
function customFavoritesSignature(items) {
  const list = Array.isArray(items) ? items : [];
  const parts = list.map((it) => {
    const n7 = String(it?.name ?? "");
    const ic = String(it?.icon ?? "");
    const cmd = String(it?.command_id ?? "");
    const dev = String(it?.device_id ?? "");
    let act = "";
    try {
      act = it?.action ? JSON.stringify(it.action) : "";
    } catch (e6) {
      act = "[unserializable]";
    }
    return `${n7}|${ic}|${cmd}|${dev}|${act}`;
  });
  return `${parts.length}:${parts.join(";;")}`;
}

// remote-card/src/backend/ha-backend.ts
var INTEGRATION_BY_PLATFORM = {
  sofabaton_x1s: "x1s",
  sofabaton_hub: "hub"
};
var HaRemoteBackend = class {
  constructor() {
    this.kind = "ha";
    this._hass = null;
    this._entityId = "";
  }
  get hass() {
    return this._hass;
  }
  get entityId() {
    return this._entityId;
  }
  setHass(hass) {
    this._hass = hass;
  }
  setTarget(target) {
    this._entityId = String(target ?? "");
  }
  snapshot() {
    if (!this._entityId) return void 0;
    return this._hass?.states?.[this._entityId];
  }
  async probeIntegration() {
    if (!this._hass?.callWS || !this._entityId) {
      throw new Error("hass.callWS unavailable");
    }
    const entry = await this._hass.callWS({
      type: "config/entity_registry/get",
      entity_id: this._entityId
    });
    return INTEGRATION_BY_PLATFORM[String(entry?.platform || "")] ?? "unknown";
  }
  entryId() {
    return String(this.snapshot()?.attributes?.entry_id ?? "");
  }
  async devicePowerState(deviceId) {
    if (!this._hass?.callWS) return null;
    const entryId = this.entryId();
    if (!entryId) return null;
    try {
      const response = await this._hass.callWS({
        type: "sofabaton_x1s/device/power_state",
        entry_id: entryId,
        device_id: deviceId
      });
      const raw = response?.power_state;
      return raw === 1 ? 1 : raw === 0 ? 0 : null;
    } catch (_err) {
      return null;
    }
  }
  async deviceKeymap(deviceId) {
    if (!this._hass?.callWS) return null;
    const entryId = this.entryId();
    if (!entryId) return null;
    return this._hass.callWS({
      type: "sofabaton_x1s/device/keymap",
      entry_id: entryId,
      device_id: deviceId
    });
  }
  async sendCommand(commandId, scopeId) {
    const serviceData = remoteSendCommandData(this._entityId, commandId, scopeId);
    if (!serviceData) return;
    await this.callService("remote", "send_command", serviceData);
  }
  async sendRawCommandList(list) {
    await this.callService("remote", "send_command", {
      entity_id: this._entityId,
      command: list
    });
  }
  async startActivity(activity) {
    await this.callService("remote", "turn_on", {
      entity_id: this._entityId,
      activity: activity.name
    });
  }
  async stopActivity() {
    await this.callService("remote", "turn_off", { entity_id: this._entityId });
  }
  async callService(domain, service, data = {}, target = void 0) {
    if (!this._hass?.callService) {
      throw new TypeError("hass.callService unavailable");
    }
    return this._hass.callService(domain, service, data, target);
  }
};

// remote-card/src/state/remote-card-store.ts
var POWER_ON_KEY_ID = 198;
var POWER_OFF_KEY_ID = 199;
var POWER_ASSUMPTION_TTL_MS = 15e3;
var LAST_DEVICE_STORAGE_PREFIX = "sofabaton-remote:last-device:";
function normalizeRemoteCardConfig(config) {
  return {
    show_activity: true,
    show_dpad: true,
    show_nav: true,
    show_mid: true,
    // Do not materialize the split volume/channel defaults here. Their
    // resolvers already default to true, and absence is what lets released
    // `show_mid` configs remain a read-side fallback.
    show_media: true,
    show_dvr: true,
    show_colors: true,
    show_abc: true,
    theme: "",
    background_override: null,
    show_automation_assist: false,
    show_macros_button: null,
    show_favorites_button: null,
    custom_favorites: [],
    max_width: 360,
    // Shrink the entire card using CSS `zoom` (0 = no shrink, higher = smaller)
    shrink: 0,
    group_order: DEFAULT_GROUP_ORDER.slice(),
    ...config
  };
}
var RemoteCardStore = class {
  constructor(onChange, host) {
    // The backend port (docs/internal/web-remote-plan.md): HA's `hass` is
    // wrapped by the HA adapter; the web remote installs a server adapter.
    this._backend = null;
    this._haBackend = null;
    this._backendUnsubscribe = null;
    this._config = null;
    this._editMode = false;
    this.previewActivity = null;
    // Integration detection (x1s vs hub)
    this.integration = null;
    this.integrationEntityId = null;
    this.integrationDetectingFor = null;
    // Hub request queue (prevents parallel requests)
    this.hubRequestSeen = null;
    this.hubQueue = null;
    this.hubQueueBusy = false;
    this.hubRequestCache = null;
    // Hub/X2 attribute caches (attributes may drop while switching)
    this.hubActivitiesCache = null;
    this.hubAssignedKeysCache = null;
    this.hubMacrosCache = null;
    this.hubFavoritesCache = null;
    this.x2LastFetchedActivityId = null;
    // Enabled-buttons cache
    this.enabledButtonsCache = [];
    this.enabledButtonsCacheKey = null;
    this.enabledButtonsInvalid = false;
    this.loadPending = false;
    // Activity switching / load indicator
    this.pendingActivity = null;
    this.pendingActivityAt = null;
    this.activityLoadActive = false;
    this.activityLoadTarget = null;
    this.activityLoadTimeout = null;
    this.commandPulseUntil = 0;
    this.commandPulseTimeout = null;
    // Preview state resolved during the last derivation
    this.previewState = null;
    // Device mode (docs/internal/device-mode-plan.md) — transient UI state,
    // never card config; the card always starts in activity mode.
    this._mode = "activity";
    this._deviceId = null;
    this.deviceKeymaps = {};
    this.deviceKeymapFetching = /* @__PURE__ */ new Set();
    /** Backoff after the backend could not answer a keymap (CR-F4a-1): without
     *  it, the render that follows the null answer re-fetched at once, a loop
     *  paced only by the HTTP round trip while the hub was busy or offline. */
    this.deviceKeymapRetry = /* @__PURE__ */ new Map();
    this.deviceKeymapRetryTimer = null;
    this.initialViewApplied = false;
    this.commandFilter = "";
    // Drawer / menu UI state (direction math stays in the element)
    this.activeDrawer = null;
    this.activityMenuOpen = false;
    // Update gating
    this.lastUpdateFingerprint = null;
    /** True while a power click's read+fire round-trip is in flight. */
    this.powerBusy = false;
    /** Optimistic post-fire assumption; see POWER_ASSUMPTION_TTL_MS. */
    this._powerAssumption = null;
    this.onChange = onChange;
    this.host = host;
  }
  // ---------- core wiring ----------
  /** The active backend, or null before the card is wired to HA or a server. */
  get backend() {
    return this._backend;
  }
  /**
   * The Lovelace `hass` object behind the HA adapter, null on any other
   * backend. HA-only consumers (Automation Assist, ha-select, the theme
   * engine) read it; the store itself never does.
   */
  get hass() {
    return this._haBackend?.hass ?? null;
  }
  get config() {
    return this._config;
  }
  get editMode() {
    return this._editMode;
  }
  setConfig(config) {
    if (!config || !config.entity) {
      throw new Error(str().card.selectEntityError);
    }
    if (Object.prototype.hasOwnProperty.call(config, "preview_activity")) {
      this.previewActivity = String(config?.preview_activity ?? "");
      writePreviewActivity(config?.entity, this.previewActivity);
    } else if (this.previewActivity == null) {
      const cached = readPreviewActivity(config?.entity);
      this.previewActivity = cached ?? "";
    }
    this._config = normalizeRemoteCardConfig(config);
    this._backend?.setTarget(String(this._config.entity));
    this.activeDrawer = null;
    this.activityMenuOpen = false;
    this.initialViewApplied = false;
    this.invalidateFingerprint();
    this.onChange();
  }
  /** HA entry point: wrap `hass` in the HA adapter and make it the backend. */
  setHass(hass) {
    if (!this._haBackend) this._haBackend = new HaRemoteBackend();
    this._haBackend.setHass(hass);
    this.setBackend(this._haBackend);
  }
  /** Generic entry point: any RemoteBackend (the web remote's server adapter). */
  setBackend(backend) {
    if (this._backend !== backend) {
      this._backendUnsubscribe?.();
      this._backendUnsubscribe = null;
      this._backend = backend;
      if (backend?.subscribe) {
        this._backendUnsubscribe = backend.subscribe(() => this.onBackendChange());
      }
    }
    if (backend && this._config?.entity) backend.setTarget(String(this._config.entity));
    this.onBackendChange();
  }
  onBackendChange() {
    void this.ensureIntegration().then(() => {
      if (!this.shouldNotify()) return;
      this.onChange();
    });
  }
  setEditMode(value) {
    this._editMode = !!value;
    this.invalidateFingerprint();
    this.onChange();
  }
  setPreviewActivity(value) {
    this.previewActivity = value ?? "";
    this.invalidateFingerprint();
  }
  connected() {
    if (this._backend?.subscribe && !this._backendUnsubscribe) {
      this._backendUnsubscribe = this._backend.subscribe(() => this.onBackendChange());
    }
  }
  disconnected() {
    this._backendUnsubscribe?.();
    this._backendUnsubscribe = null;
    if (this.commandPulseTimeout) clearTimeout(this.commandPulseTimeout);
    if (this.activityLoadTimeout) clearTimeout(this.activityLoadTimeout);
    this.commandPulseTimeout = null;
    this.commandPulseUntil = 0;
    this.activityLoadTimeout = null;
    if (this.deviceKeymapRetryTimer) clearTimeout(this.deviceKeymapRetryTimer);
    this.deviceKeymapRetryTimer = null;
  }
  // ---------- update gating ----------
  invalidateFingerprint() {
    this.lastUpdateFingerprint = null;
  }
  shouldNotify() {
    const nextFingerprint = this.updateFingerprint();
    if (nextFingerprint === this.lastUpdateFingerprint) return false;
    this.lastUpdateFingerprint = nextFingerprint;
    return true;
  }
  updateFingerprint() {
    const entityId = String(this._config?.entity || "");
    const remote = entityId ? this.remoteState() : null;
    const attrs = remote?.attributes || {};
    const themeName = String(this._config?.theme || "");
    const themes = this.hass?.themes;
    const themeDef = themeName ? themes?.themes?.[themeName] : null;
    const themeMode = themes?.darkMode ? "dark" : "light";
    const keymapEntry = this._deviceId != null ? this.deviceKeymaps[String(this._deviceId)] : null;
    return [
      entityId,
      String(remote?.state ?? ""),
      String(attrs?.current_activity_id ?? ""),
      String(attrs?.current_activity ?? ""),
      String(attrs?.load_state ?? ""),
      String(attrs?.hub_version ?? ""),
      stableJsonSignature(attrs?.activities),
      stableJsonSignature(attrs?.devices),
      stableJsonSignature(attrs?.assigned_keys),
      stableJsonSignature(attrs?.macro_keys),
      stableJsonSignature(attrs?.favorite_keys),
      // A binding-only edit changes only this; the keys' long-press arming
      // is computed at render time from it (CR-F4a-3).
      stableJsonSignature(attrs?.long_press_keys),
      stableJsonSignature(this._config?.background_override),
      themeName,
      themeMode,
      stableJsonSignature(themeDef),
      this._editMode ? "1" : "0",
      String(this.previewActivity ?? ""),
      this.integration || "",
      this._mode,
      String(this._deviceId ?? ""),
      keymapEntry ? `${keymapEntry.status}:${keymapEntry.version ?? 0}:${keymapEntry.buttons.length}:${keymapEntry.commands.length}` : "",
      stableJsonSignature(attrs?.keymap_versions)
    ].join("|");
  }
  // ---------- integration detection ----------
  async ensureIntegration() {
    if (!this._backend || !this._config?.entity) return;
    const entityId = String(this._config.entity);
    if (this.integrationEntityId && this.integrationEntityId !== entityId) {
      this.hubRequestCache = null;
      this.hubRequestSeen = null;
      this.hubQueue = null;
      this.hubQueueBusy = false;
      this.hubActivitiesCache = null;
      this.hubAssignedKeysCache = null;
      this.hubMacrosCache = null;
      this.hubFavoritesCache = null;
      this.x2LastFetchedActivityId = null;
      this._mode = "activity";
      this._deviceId = null;
      this.deviceKeymaps = {};
      this.commandFilter = "";
      this.initialViewApplied = false;
    }
    if (this.integrationEntityId === entityId && this.integration) return;
    if (this.integrationDetectingFor === entityId) return;
    this.integrationDetectingFor = entityId;
    try {
      this.integration = await this._backend.probeIntegration();
      this.integrationEntityId = entityId;
    } catch (e6) {
      this.integration = null;
      this.integrationEntityId = entityId;
    } finally {
      this.integrationDetectingFor = null;
      this.invalidateFingerprint();
    }
  }
  isHubIntegration() {
    return this.integration === "hub";
  }
  hubVersion() {
    return hubVersionFromState(this.remoteState());
  }
  isX2() {
    return isX2Hub(this.hubVersion(), this.isHubIntegration());
  }
  supportsUnicodeCommandNames() {
    return supportsUnicodeCommandNames(this.hubVersion(), this.isHubIntegration());
  }
  // ---------- device mode ----------
  mode() {
    return this._mode;
  }
  currentDeviceId() {
    return this._deviceId;
  }
  devices() {
    return devicesFromRemote(this.remoteState());
  }
  deviceNameForId(deviceId) {
    return deviceNameForId(this.devices(), deviceId) || null;
  }
  /**
   * Device mode capability: x1s integration only (the official
   * sofabaton_hub integration has no device keymap path), the
   * device_mode.enabled master switch (absent = on), and a non-empty
   * `devices` attribute (published only while the persistent cache is
   * enabled). The show_device_toggle layout switch is deliberately NOT
   * part of this: it only hides the toggle BUTTON (which may strand the
   * user in one mode by design), never the mode itself.
   */
  deviceModeAvailable() {
    if (this.integration !== "x1s") return false;
    if (!deviceModeEnabledInConfig(this._config)) return false;
    return this.devices().length > 0;
  }
  /**
   * Apply the configured opening view once per config: device_mode
   * .open_device puts the card in device mode on that device. Retries until
   * the capability resolves (integration probe + devices attribute are
   * async).
   */
  maybeApplyInitialView() {
    if (this.initialViewApplied) return;
    const openDevice = openDeviceFromConfig(this._config);
    if (openDevice == null) {
      this.initialViewApplied = true;
      return;
    }
    if (!this.deviceModeAvailable()) return;
    this.initialViewApplied = true;
    const id = Number(openDevice);
    if (!this.devices().some((device) => device.id === id)) return;
    this._mode = "device";
    this._deviceId = id;
    void this.ensureDeviceKeymap(id);
  }
  setMode(next) {
    if (this._mode === next) return;
    this._mode = next;
    this.activeDrawer = null;
    this.commandFilter = "";
    if (next === "device") {
      const remembered = this.readLastDevice();
      const devices = this.devices();
      this._deviceId = remembered != null && devices.some((device) => device.id === remembered) ? remembered : null;
      if (this._deviceId != null) void this.ensureDeviceKeymap(this._deviceId);
    }
    this.invalidateFingerprint();
    this.onChange();
  }
  toggleMode() {
    this.setMode(this._mode === "device" ? "activity" : "device");
  }
  setDevice(deviceId) {
    const next = deviceId != null && Number.isFinite(Number(deviceId)) ? Number(deviceId) : null;
    if (this._deviceId === next) return;
    this._deviceId = next;
    this.commandFilter = "";
    this.writeLastDevice(next);
    if (next != null) void this.ensureDeviceKeymap(next);
    this.invalidateFingerprint();
    this.onChange();
  }
  setCommandFilter(value) {
    this.commandFilter = String(value ?? "");
    this.onChange();
  }
  deviceKeymapState(deviceId = this._deviceId) {
    if (deviceId == null) return null;
    return this.deviceKeymaps[String(deviceId)] ?? null;
  }
  /** Power button render gate: keymap ready AND backend says configured. */
  devicePowerConfigured(deviceId = this._deviceId) {
    const entry = this.deviceKeymapState(deviceId);
    return entry?.status === "ready" && entry.powerConfigured === true;
  }
  async fetchDevicePowerState(deviceId) {
    const backend = this._backend;
    if (!backend) return null;
    try {
      return await backend.devicePowerState(deviceId);
    } catch (_err) {
      return null;
    }
  }
  /**
   * Power button click: look up the device's current power state, then
   * fire the opposite power macro (198 POWER_ON / 199 POWER_OFF) through
   * the ordinary device-scope send path. The state read is skipped inside
   * the optimistic window after our own fire (the hub's tracked byte
   * commits only after the macro runs). An unreadable state aborts the
   * click: firing blind would desync the hub's power bookkeeping.
   */
  async toggleDevicePower() {
    if (this._editMode || this.powerBusy) return;
    const backend = this._backend;
    if (!backend || !this._config?.entity) return;
    const deviceId = this._deviceId;
    if (deviceId == null || !this.devicePowerConfigured(deviceId)) return;
    this.powerBusy = true;
    this.onChange();
    try {
      let state = null;
      const assumption = this._powerAssumption;
      if (assumption && assumption.deviceId === deviceId && Date.now() - assumption.at < POWER_ASSUMPTION_TTL_MS) {
        state = assumption.state;
      } else {
        state = await this.fetchDevicePowerState(deviceId);
      }
      if (state == null) return;
      const keyId = state === 1 ? POWER_OFF_KEY_ID : POWER_ON_KEY_ID;
      this.triggerCommandPulse();
      await backend.sendCommand(keyId, deviceId);
      this._powerAssumption = {
        deviceId,
        state: state === 1 ? 0 : 1,
        at: Date.now()
      };
    } finally {
      this.powerBusy = false;
      this.onChange();
    }
  }
  /** Commands for the current device, in the remote's order, filtered. */
  filteredCommands() {
    const entry = this.deviceKeymapState();
    if (!entry || entry.status !== "ready") return [];
    return this.filterCommands(entry.commands);
  }
  /**
   * Fetch one device's keymap from the backend cache projection. Single
   * fetch per device per card lifetime — the remote card never invalidates
   * cache (control panel owns cache management).
   */
  /** The backend's version for a device's keymap (0 when it publishes none). */
  keymapVersion(deviceId) {
    const versions = this.remoteState()?.attributes?.keymap_versions;
    return Number(versions?.[String(deviceId)] ?? 0) || 0;
  }
  /** True when a device's keymap must be (re)fetched: absent, or behind the backend's version. */
  keymapStale(deviceId) {
    const entry = this.deviceKeymaps[String(deviceId)];
    if (!entry) return true;
    if (entry.status === "loading") return false;
    return (entry.version ?? 0) !== this.keymapVersion(deviceId);
  }
  /** Re-render once the keymap backoff ends, so the fetch is retried even
   *  when nothing else changes meanwhile. */
  scheduleKeymapRetry(delayMs) {
    if (this.deviceKeymapRetryTimer) clearTimeout(this.deviceKeymapRetryTimer);
    this.deviceKeymapRetryTimer = setTimeout(() => {
      this.deviceKeymapRetryTimer = null;
      this.invalidateFingerprint();
      this.onChange();
    }, delayMs);
  }
  async ensureDeviceKeymap(deviceId) {
    const key = String(deviceId);
    if (!this.keymapStale(deviceId)) return;
    const backend = this._backend;
    if (!backend) return;
    if (this.deviceKeymapFetching.has(key)) return;
    const retry = this.deviceKeymapRetry.get(key);
    if (retry && Date.now() < retry.at) return;
    const version = this.keymapVersion(deviceId);
    const previous = this.deviceKeymaps[key];
    if (!previous) {
      this.deviceKeymaps[key] = { status: "loading", buttons: [], commands: [], version };
    }
    this.deviceKeymapFetching.add(key);
    try {
      const response = await backend.deviceKeymap(deviceId);
      if (response === null) {
        const delayMs = Math.min((retry?.delayMs ?? 500) * 2, 3e4);
        this.deviceKeymapRetry.set(key, { at: Date.now() + delayMs, delayMs });
        this.scheduleKeymapRetry(delayMs);
        if (!previous) {
          delete this.deviceKeymaps[key];
          this.invalidateFingerprint();
          this.onChange();
        }
        return;
      }
      this.deviceKeymapRetry.delete(key);
      const keymap = response?.keymap;
      if (!keymap) {
        this.deviceKeymaps[key] = {
          status: "cache_miss",
          buttons: [],
          commands: [],
          version
        };
      } else {
        const buttons = new Set(
          (Array.isArray(keymap.buttons) ? keymap.buttons : []).map(
            (code) => Number(code)
          )
        );
        for (const binding of Array.isArray(keymap.bindings) ? keymap.bindings : []) {
          if (Number(binding?.command_id)) buttons.add(Number(binding.button_id));
        }
        this.deviceKeymaps[key] = {
          status: "ready",
          buttons: [...buttons].filter((code) => Number.isFinite(code)),
          commands: (Array.isArray(keymap.commands) ? keymap.commands : []).map((command) => ({
            command_id: Number(command?.command_id),
            name: String(command?.name ?? "")
          })).filter((command) => Number.isFinite(command.command_id) && command.name),
          powerConfigured: keymap.power_configured === true,
          version
        };
      }
    } catch (_err) {
      this.deviceKeymaps[key] = { status: "error", buttons: [], commands: [], version };
    } finally {
      this.deviceKeymapFetching.delete(key);
    }
    this.invalidateFingerprint();
    this.onChange();
  }
  lastDeviceStorageKey() {
    const entity = String(this._config?.entity || "");
    return entity ? `${LAST_DEVICE_STORAGE_PREFIX}${entity}` : null;
  }
  readLastDevice() {
    const key = this.lastDeviceStorageKey();
    if (!key || typeof window === "undefined") return null;
    try {
      const raw = window.localStorage?.getItem(key);
      const id = raw == null ? NaN : Number(raw);
      return Number.isFinite(id) ? id : null;
    } catch (_err) {
      return null;
    }
  }
  writeLastDevice(deviceId) {
    const key = this.lastDeviceStorageKey();
    if (!key || typeof window === "undefined") return;
    try {
      if (deviceId == null) {
        window.localStorage?.removeItem(key);
      } else {
        window.localStorage?.setItem(key, String(deviceId));
      }
    } catch (_err) {
    }
  }
  // ---------- basic state helpers ----------
  remoteState() {
    return this._backend?.snapshot();
  }
  currentActivityId() {
    return currentActivityIdFromRemote(this.remoteState());
  }
  activities() {
    const { activities, nextHubActivitiesCache } = activitiesFromRemote(
      this.remoteState(),
      this.isHubIntegration(),
      this.hubActivitiesCache
    );
    this.hubActivitiesCache = nextHubActivitiesCache;
    return activities;
  }
  currentActivityLabel() {
    return currentActivityLabelFromRemote(this.remoteState(), this.activities());
  }
  activityNameForId(activityId) {
    return activityNameForId(this.activities(), activityId) ?? null;
  }
  previewSelectionState(activities) {
    return previewSelection(
      this._editMode,
      this.previewActivity,
      Array.isArray(activities) ? activities : this.activities()
    );
  }
  effectiveActivityId() {
    if (this.previewState) return this.previewState.activityId;
    return this.currentActivityId();
  }
  isActivityOn(activityId, activities) {
    return isActivityOn(
      activityId,
      Array.isArray(activities) ? activities : this.activities(),
      this.currentActivityLabel()
    );
  }
  // ---------- layout / capability gating ----------
  layoutConfig(activityId = this.effectiveActivityId()) {
    return layoutConfigForActivity(this._config, activityId);
  }
  groupOrderList(activityId = null) {
    const layout = layoutConfigForActivity(
      this._config,
      activityId ?? this.effectiveActivityId()
    );
    return normalizedGroupOrder(layout?.group_order);
  }
  layoutSignature(layoutKey, layoutConfig) {
    const order = normalizedGroupOrder(layoutConfig?.group_order);
    const parts = [
      `activity:${layoutKey ?? "off"}`,
      `order:${order.join(",")}`
    ];
    for (const key of LAYOUT_KEYS) {
      if (key === "group_order") continue;
      parts.push(`${key}:${String(layoutConfig?.[key])}`);
    }
    return parts.join("|");
  }
  showMacrosButton() {
    return macrosButtonEnabled(this.layoutConfig());
  }
  showFavoritesButton() {
    return favoritesButtonEnabled(this.layoutConfig());
  }
  customFavorites() {
    const arr = this._config?.custom_favorites;
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (let i7 = 0; i7 < arr.length; i7++) {
      const norm = normalizeCustomFavorite(arr[i7], i7);
      if (norm) out.push(norm);
    }
    return out;
  }
  customFavoritesSignature(items) {
    return customFavoritesSignature(items);
  }
  automationAssistEnabled() {
    return Boolean(this._config?.show_automation_assist);
  }
  // ---------- enabled buttons ----------
  enabledButtons() {
    return this.enabledButtonsCache || [];
  }
  isEnabled(id) {
    if (this._mode === "device") {
      const entry = this.deviceKeymapState();
      if (!entry || entry.status !== "ready") return true;
      return entry.buttons.includes(Number(id));
    }
    const enabled = this.enabledButtons();
    if (this.enabledButtonsInvalid) return true;
    if (!enabled.length) return true;
    return enabled.some((entry) => entry.command === Number(id));
  }
  /**
   * True when any of `ids` is bound on the current page. Unlike isEnabled
   * this fails CLOSED without data: it gates an affordance (the number pad
   * hint), not a key, so "unknown" must not render it.
   */
  anyKeyBound(ids) {
    if (this._mode === "device") {
      const entry = this.deviceKeymapState();
      if (!entry || entry.status !== "ready") return false;
      return ids.some((id) => entry.buttons.includes(id));
    }
    if (this.enabledButtonsInvalid) return false;
    const enabled = this.enabledButtons();
    return ids.some((id) => enabled.some((entry) => entry.command === id));
  }
  commandTarget(id) {
    const enabled = this.enabledButtons();
    const match = enabled.find((entry) => entry.command === Number(id));
    return match || null;
  }
  resolveCommandDeviceId(commandId, deviceId = null) {
    const resolved = deviceId != null ? Number(deviceId) : this.commandTarget(commandId)?.activity_id ?? this.currentActivityId();
    if (resolved == null || !Number.isFinite(Number(resolved))) return null;
    return Number(resolved);
  }
  // ---------- load indicator ----------
  /** The narrow activity-switch flag (excludes the command pulse). */
  activityLoadingActive() {
    return this.activityLoadActive;
  }
  isLoadingActive() {
    const isActivityLoading = Boolean(this.activityLoadActive);
    const isPulse = this.commandPulseUntil && Date.now() < this.commandPulseUntil;
    return isActivityLoading || Boolean(isPulse) || this.loadPending;
  }
  triggerCommandPulse() {
    this.commandPulseUntil = Date.now() + 1e3;
    this.host.onCommandPulseChange?.(true);
    if (this.commandPulseTimeout) clearTimeout(this.commandPulseTimeout);
    this.commandPulseTimeout = setTimeout(() => {
      this.commandPulseUntil = 0;
      this.commandPulseTimeout = null;
      this.host.onCommandPulseChange?.(false);
    }, 1e3);
  }
  startActivityLoading(target) {
    this.activityLoadTarget = String(target ?? "");
    this.activityLoadActive = true;
    this.onChange();
    if (this.activityLoadTimeout) clearTimeout(this.activityLoadTimeout);
    this.activityLoadTimeout = setTimeout(() => {
      if (this.activityLoadActive) {
        this.activityLoadActive = false;
        this.onChange();
      }
    }, 6e4);
  }
  /**
   * A control request was refused (the server answers 409/404, HA raises).
   * The card must not keep waiting for an activity switch that will not
   * happen; the rejection itself stops here (CR-F4a-7). The server backend
   * shows it on the host's banner.
   */
  controlFailed() {
    this.pendingActivity = null;
    this.pendingActivityAt = null;
    this.stopActivityLoading();
  }
  stopActivityLoading(notify = true) {
    if (!this.activityLoadActive) return;
    this.activityLoadActive = false;
    this.activityLoadTarget = null;
    if (this.activityLoadTimeout) clearTimeout(this.activityLoadTimeout);
    this.activityLoadTimeout = null;
    if (notify) this.onChange();
  }
  // ---------- hub request queue ----------
  hubInitState() {
    const next = initHubRuntimeState(this.hubRequestSeen, this.hubQueue);
    this.hubRequestSeen = next.requestSeen;
    this.hubQueue = next.queue;
  }
  hubQueueIdle() {
    const queue = Array.isArray(this.hubQueue) ? this.hubQueue.length : 0;
    return !this.hubQueueBusy && queue === 0;
  }
  hubEnqueueCommand(list, { priority = false, gapMs = 150 } = {}) {
    if (!this.isHubIntegration()) return;
    if (!this._backend || !this._config?.entity) return;
    this.hubInitState();
    this.hubQueue = enqueueHubCommand(this.hubQueue, list, { priority, gapMs });
    this.hubDrainQueue().catch(() => {
    });
  }
  hubEnqueueRequest(list, requestKey) {
    if (!this.isHubIntegration()) return;
    if (!this._backend || !this._config?.entity) return;
    this.hubInitState();
    if (requestKey && wasHubRequested(this.hubRequestSeen, requestKey)) return;
    if (requestKey) {
      this.hubRequestSeen = markHubRequested(this.hubRequestSeen, requestKey);
    }
    this.hubEnqueueCommand(list, { priority: false, gapMs: 3e3 });
  }
  async hubDrainQueue() {
    if (!this.isHubIntegration()) return;
    if (!this._backend || !this._config?.entity) return;
    this.hubInitState();
    if (this.hubQueueBusy) return;
    this.hubQueueBusy = true;
    try {
      while (this.hubQueue.length) {
        const next = this.hubQueue.shift();
        if (!next?.list) continue;
        await this._backend?.sendRawCommandList?.(next.list);
        const gap = Number.isFinite(Number(next?.gapMs)) ? Number(next.gapMs) : 750;
        await sleep(gap);
      }
    } finally {
      this.hubQueueBusy = false;
      this.host.onHubQueueDrained?.();
    }
  }
  hubThrottle(key, minIntervalMs = 3e3) {
    this.hubRequestCache = this.hubRequestCache || {};
    return throttleHubRequest(this.hubRequestCache, key, minIntervalMs);
  }
  async hubSendCommandList(list, throttleKey = null, minIntervalMs = 3e3) {
    if (this._editMode) return;
    if (!this.isHubIntegration()) return;
    if (!this._backend || !this._config?.entity) return;
    this.hubInitState();
    if (throttleKey) {
      if (!this.hubThrottle(throttleKey, minIntervalMs)) return;
    }
    if (this.hubQueueBusy || Array.isArray(this.hubQueue) && this.hubQueue.length) {
      this.hubEnqueueCommand(list, { priority: true, gapMs: 150 });
      return;
    }
    await this._backend?.sendRawCommandList?.(list);
  }
  hubRequestBasicData() {
    const entityId = String(this._config?.entity || "");
    this.hubEnqueueRequest(requestBasicDataCommand(), basicDataRequestKey(entityId));
  }
  hubRequestAssignedKeys(activityId) {
    const command = requestAssignedKeysCommand(activityId);
    if (!command) return;
    this.hubEnqueueCommand(command, { priority: false, gapMs: 3e3 });
  }
  hubRequestFavoriteKeys(activityId) {
    const command = requestFavoriteKeysCommand(activityId);
    if (!command) return;
    this.hubEnqueueCommand(command, { priority: false, gapMs: 3e3 });
  }
  hubRequestMacroKeys(activityId) {
    const command = requestMacroKeysCommand(activityId);
    if (!command) return;
    this.hubEnqueueCommand(command, { priority: false, gapMs: 3e3 });
  }
  async hubStartActivity(activityId) {
    const command = startActivityCommand(activityId);
    if (!command) return;
    await this.hubSendCommandList(command);
  }
  async hubStopActivity(activityId) {
    const command = stopActivityCommand(activityId);
    if (!command) return;
    await this.hubSendCommandList(command);
  }
  // ---------- actions ----------
  async callService(domain, service, data, target = void 0) {
    const backend = this._backend;
    if (!backend?.callService) {
      throw new TypeError("service calls are unavailable on this backend");
    }
    await backend.callService(domain, service, data, target);
  }
  async runLovelaceAction(actionConfig, context = null) {
    if (this._editMode) return;
    if (!actionConfig || typeof actionConfig !== "object") return;
    const action = String(actionConfig.action || "").toLowerCase();
    const implicitService = (!action || action === "default") && (actionConfig.service || actionConfig.perform_action);
    if (action === "none") return;
    if (action === "call-service" || action === "perform-action" || implicitService) {
      const svc = String(actionConfig.service || actionConfig.perform_action || "").trim();
      if (!svc.includes(".")) return;
      const [domain, service] = svc.split(".", 2);
      const serviceData = {
        ...actionConfig.service_data || actionConfig.data || {}
      };
      const target = actionConfig.target && typeof actionConfig.target === "object" ? actionConfig.target : void 0;
      await this.callService(domain, service, serviceData, target);
      return;
    }
    if (action === "toggle") {
      const entityId = actionConfig.entity_id || actionConfig.entity || context?.entity_id || context?.entityId;
      if (!entityId) return;
      await this.callService("homeassistant", "toggle", { entity_id: entityId });
      return;
    }
    if (action === "more-info") {
      const entityId = actionConfig.entity_id || actionConfig.entity || context?.entity_id || context?.entityId;
      if (!entityId) return;
      this.host.fireEvent("hass-more-info", { entityId });
      return;
    }
    if (action === "navigate") {
      const path = actionConfig.navigation_path;
      if (!path) return;
      history.pushState(null, "", String(path));
      window.dispatchEvent(
        new Event("location-changed", { bubbles: true, composed: true })
      );
      return;
    }
    if (action === "url") {
      const url = actionConfig.url_path;
      if (!url) return;
      window.open(String(url), "_blank");
      return;
    }
    if (action === "fire-dom-event") {
      this.host.fireEvent("ll-custom", actionConfig);
      return;
    }
  }
  async sendCommand(commandId, deviceId = null) {
    if (this._editMode) return;
    if (!this._backend || !this._config?.entity) return;
    const resolvedDevice = this._mode === "device" ? deviceId != null && Number.isFinite(Number(deviceId)) ? Number(deviceId) : this._deviceId : this.resolveCommandDeviceId(commandId, deviceId);
    if (this._mode === "device" && resolvedDevice == null) return;
    if (this.isHubIntegration()) {
      const command = hubAssignedKeyCommand(resolvedDevice, commandId);
      if (!command) return;
      await this.hubSendCommandList(command);
      return;
    }
    await this._backend.sendCommand(commandId, resolvedDevice);
  }
  /**
   * A button's hub long-press binding on one entity page, or null
   * (docs/internal/long-press-plan.md). Gated on the x1s integration (the
   * official sofabaton_hub integration has no keymap detail source) and on
   * the `long_press_keys` attribute, which the backend publishes only
   * while the persistent cache is enabled and only for pages whose keymap
   * details are populated. Hold-repeat precedence is the caller's concern
   * (it needs the key spec, not the button id).
   */
  longPressBindingForButton(buttonId, scopeId) {
    if (this.integration !== "x1s") return null;
    const attrs = this.remoteState()?.attributes;
    return hubLongPressBinding(attrs, scopeId, buttonId);
  }
  /** True when holding this hard button should fire its long-press binding. */
  longPressAvailableForButton(buttonId, scopeId) {
    return this.longPressBindingForButton(buttonId, scopeId) !== null;
  }
  /**
   * Fire a button's hub long-press binding. The card resolves the pair and
   * sends it exactly like a favorite (`send_command {command, device}`):
   * the entity and its services have no long-press concept. Guarded like
   * sendCommand; never reached for sofabaton_hub (the gate above stays
   * null there).
   */
  async sendLongPress(buttonId, scopeId) {
    if (this._editMode) return;
    if (!this._backend || !this._config?.entity) return;
    const binding = this.longPressBindingForButton(buttonId, scopeId);
    if (!binding) return;
    await this._backend.sendCommand(binding.command_id, binding.device_id);
  }
  async sendDrawerItem(itemType, commandId, deviceId, rawItem) {
    if (this._editMode) return;
    if (!this.isHubIntegration()) {
      return this.sendCommand(commandId, deviceId);
    }
    if (!this._backend || !this._config?.entity) return;
    const activityId = Number(deviceId ?? this.currentActivityId());
    const keyId = Number(commandId);
    if (!Number.isFinite(keyId)) return;
    if (itemType === "macros") {
      const command2 = hubMacroKeyCommand(activityId, keyId);
      if (!command2) return;
      return this.hubSendCommandList(command2);
    }
    if (itemType === "favorites") {
      const device = Number(rawItem?.device_id ?? rawItem?.device);
      const command2 = hubFavoriteKeyCommand(device, keyId);
      if (!command2) return;
      return this.hubSendCommandList(command2);
    }
    const command = hubAssignedKeyCommand(activityId, keyId);
    if (!command) return;
    return this.hubSendCommandList(command);
  }
  async sendCustomFavoriteCommand(commandId, deviceId) {
    if (this._editMode) return;
    if (!this._backend || !this._config?.entity) return;
    const cmd = Number(commandId);
    const dev = Number(deviceId);
    if (!Number.isFinite(cmd) || !Number.isFinite(dev)) return;
    if (this.isHubIntegration()) {
      const command = hubFavoriteKeyCommand(dev, cmd);
      if (!command) return;
      await this.hubSendCommandList(command);
      return;
    }
    await this._backend.sendCommand(cmd, dev);
  }
  async setActivity(option) {
    if (this._editMode) return;
    if (option == null || option === "") return;
    const selected = String(option);
    const current = this.currentActivityLabel();
    if (selected === current) return;
    this.pendingActivity = selected;
    this.pendingActivityAt = Date.now();
    this.startActivityLoading(selected);
    if (this.isHubIntegration()) {
      if (isPoweredOffLabel(selected)) {
        const currentId = this.currentActivityId();
        if (currentId != null) {
          await this.hubStopActivity(currentId);
        }
        return;
      }
      const match = this.activities().find((a4) => a4.name === selected);
      const activityId = match?.id;
      if (activityId == null) return;
      await this.hubStartActivity(activityId);
      return;
    }
    const backend = this._backend;
    if (!backend) return;
    if (isPoweredOffLabel(selected)) {
      await backend.stopActivity();
      return;
    }
    const target = this.activities().find((activity) => activity.name === selected);
    await backend.startActivity({ id: target?.id ?? null, name: selected });
  }
  // ---------- runtime derivation (the state half of the legacy _update) ----------
  /**
   * Resolve everything the render needs for the current hass/config state,
   * updating the hub caches, firing the on-demand hub fetches, refreshing the
   * enabled-buttons cache, and settling pending-activity bookkeeping — the
   * exact sequence the legacy _update() ran before touching the DOM.
   */
  deriveRuntimeState() {
    const remote = this.remoteState();
    const activities = this.activities();
    const preview = this.previewSelectionState(activities);
    this.previewState = preview;
    this.maybeApplyInitialView();
    let mode = preview ? preview.mode === "device" ? "device" : "activity" : this._mode;
    if (mode === "device" && !preview && !this.deviceModeAvailable()) {
      mode = "activity";
    }
    const activityId = preview ? preview.activityId : this.currentActivityId();
    const deviceId = mode === "device" ? preview ? preview.deviceId ?? null : this._deviceId : null;
    const layoutConfig = mode === "device" ? layoutConfigForDevice(this._config, deviceId) : layoutConfigForActivity(this._config, activityId);
    if (mode === "device" && deviceId != null && this.keymapStale(deviceId)) {
      void this.ensureDeviceKeymap(deviceId);
    }
    const keymapEntry = mode === "device" ? this.deviceKeymapState(deviceId) : null;
    const isUnavailable = remote?.state === "unavailable";
    const attrs = remote?.attributes ?? {};
    const loadState = attrs?.load_state;
    const assignedKeys = attrs?.assigned_keys;
    const macroKeys = attrs?.macro_keys;
    const favoriteKeys = attrs?.favorite_keys;
    const resolvedHubData = resolveHubActivityData({
      isHubIntegration: this.isHubIntegration(),
      activityId,
      assignedKeys,
      macroKeys,
      favoriteKeys,
      hubAssignedKeysCache: this.hubAssignedKeysCache || {},
      hubMacrosCache: this.hubMacrosCache || {},
      hubFavoritesCache: this.hubFavoritesCache || {}
    });
    this.hubAssignedKeysCache = resolvedHubData.hubAssignedKeysCache;
    this.hubMacrosCache = resolvedHubData.hubMacrosCache;
    this.hubFavoritesCache = resolvedHubData.hubFavoritesCache;
    if (this.isHubIntegration() && !isUnavailable) {
      if (activities.length === 0 && loadState !== "loading") {
        this.hubRequestBasicData();
      }
      if (activityId != null) {
        const confirmedActivityId = Number(activityId);
        if (this.x2LastFetchedActivityId !== confirmedActivityId) {
          this.x2LastFetchedActivityId = confirmedActivityId;
          this.hubRequestAssignedKeys(confirmedActivityId);
          this.hubRequestMacroKeys(confirmedActivityId);
          this.hubRequestFavoriteKeys(confirmedActivityId);
        }
      }
    } else if (this.isHubIntegration() && activityId == null) {
      this.x2LastFetchedActivityId = null;
    }
    const rawAssignedKeys = resolvedHubData.rawAssignedKeys;
    const enabledButtonsSig = enabledButtonsSignature(rawAssignedKeys);
    if (this.enabledButtonsCacheKey !== enabledButtonsSig) {
      this.enabledButtonsCacheKey = enabledButtonsSig;
      const parsed = Array.isArray(rawAssignedKeys) ? rawAssignedKeys.map((entry) => ({
        command: Number(entry),
        activity_id: activityId
      })).filter((entry) => Number.isFinite(entry.command)) : [];
      this.enabledButtonsInvalid = Array.isArray(rawAssignedKeys) && parsed.length === 0;
      this.enabledButtonsCache = parsed;
    }
    const loadPending = mode !== "device" && !isUnavailable && !preview && loadState === "loading" && (activityId == null ? activities.length === 0 : rawAssignedKeys == null);
    this.loadPending = loadPending;
    const pendingAge = this.pendingActivityAt ? Date.now() - this.pendingActivityAt : null;
    const pendingExpired = pendingAge != null && pendingAge > 15e3;
    let selectState = null;
    let deviceSelectState = null;
    let isPoweredOff = false;
    let currentLabel = "";
    if (isUnavailable) {
      this.stopActivityLoading(false);
    } else if (mode === "device") {
      deviceSelectState = buildDeviceSelectState({
        editMode: this._editMode,
        preview,
        devices: this.devices(),
        currentDeviceId: deviceId
      });
      currentLabel = deviceId != null ? this.deviceNameForId(deviceId) ?? "" : "";
      isPoweredOff = false;
    } else {
      selectState = buildActivitySelectState({
        editMode: this._editMode,
        preview,
        activities,
        currentActivityLabel: this.currentActivityLabel(),
        pendingActivity: this.pendingActivity,
        pendingExpired
      });
      currentLabel = selectState.current;
      isPoweredOff = preview ? Boolean(preview.poweredOff) : activityId == null || Boolean(selectState.poweredOff);
      if (selectState.clearPending) {
        this.pendingActivity = null;
        this.pendingActivityAt = null;
      }
      const currentActivity = this.currentActivityLabel();
      if (this.activityLoadActive && this.activityLoadTarget) {
        const targetIsOff = isPoweredOffLabel(this.activityLoadTarget);
        if (targetIsOff && isPoweredOff || currentActivity === this.activityLoadTarget) {
          this.stopActivityLoading(false);
        }
      }
    }
    const showVolume = volumeGroupEnabled(layoutConfig);
    const showChannel = channelGroupEnabled(layoutConfig);
    const showMedia = mediaGroupEnabled(layoutConfig);
    const showDvr = dvrGroupEnabled(layoutConfig);
    const deviceModeAvailable = this.deviceModeAvailable() && deviceToggleEnabled(layoutConfig);
    const layoutKey = mode === "device" ? deviceLayoutKey(deviceId) : activityId;
    const commands = keymapEntry?.status === "ready" ? this.filterCommands(keymapEntry.commands) : [];
    const deviceNotice = mode !== "device" ? "" : keymapEntry?.status === "cache_miss" ? this._backend?.kind === "server" ? str().card.deviceKeymapMissingServer : str().card.deviceKeymapMissing : keymapEntry?.status === "error" ? str().card.deviceKeymapError : "";
    return {
      remote,
      isUnavailable,
      loadState,
      activities,
      preview,
      activityId,
      mode,
      deviceId,
      keymapEntry,
      keymapLoading: keymapEntry?.status === "loading",
      loadPending,
      commands,
      commandFilter: this.commandFilter,
      showCommandsButton: commandsButtonEnabled(layoutConfig),
      deviceModeAvailable,
      layoutConfig,
      layoutSignature: this.layoutSignature(layoutKey, layoutConfig),
      macros: resolvedHubData.macros,
      favorites: resolvedHubData.favorites,
      customFavorites: this.customFavorites(),
      rawAssignedKeys,
      selectState,
      deviceSelectState,
      currentLabel,
      isPoweredOff,
      isX2: this.isX2(),
      showVolume,
      showChannel,
      showMedia,
      showDvr,
      noActivitiesMessage: mode === "device" ? deviceNotice : noActivitiesWarning(isUnavailable, activities.length, loadState)
    };
  }
  /** The device's commands in the order the backend gives them, which is
   *  the order the physical remote lists them (command sort; the user can
   *  change it in the device editor), narrowed by the filter box. */
  filterCommands(commands) {
    const needle = this.commandFilter.trim().toLowerCase();
    return needle ? commands.filter((command) => command.name.toLowerCase().includes(needle)) : [...commands];
  }
};

// remote-card/src/remote-card-assist-yaml.ts
function yamlScalar(value) {
  const text = String(value ?? "");
  const plain = text !== "" && text === text.trim() && !/^[-?:,[\]{}#&*!|>'"%@`]/.test(text) && !/: |:$| #/.test(text) && !/^(?:y|yes|n|no|true|false|on|off|null|~)$/i.test(text) && !/^[-+]?(?:\d|\.\d)/.test(text) && !/[\u0000-\u001f]/.test(text);
  return plain ? text : JSON.stringify(text);
}
function automationAssistRemoteYaml(capture, entityId, hubIntegration) {
  if (!capture || !entityId) return "";
  const kind = capture.kind || "button";
  if (kind === "activity") {
    if (hubIntegration) {
      if (!Number.isFinite(Number(capture.activityId))) return "";
      return [
        "action: remote.send_command",
        "target:",
        `  entity_id: ${entityId}`,
        "data:",
        "  command:",
        "    - type:start_activity",
        `    - activity_id:${capture.activityId}`
      ].join("\n");
    }
    return [
      "action: remote.turn_on",
      "target:",
      `  entity_id: ${entityId}`,
      "data:",
      `  activity: ${yamlScalar(capture.activityName)}`
    ].join("\n");
  }
  if (kind === "power") {
    if (hubIntegration) {
      if (!Number.isFinite(Number(capture.activityId))) return "";
      return [
        "action: remote.send_command",
        "target:",
        `  entity_id: ${entityId}`,
        "data:",
        "  command:",
        "    - type:stop_activity",
        `    - activity_id:${capture.activityId}`
      ].join("\n");
    }
    return [
      "action: remote.turn_off",
      "target:",
      `  entity_id: ${entityId}`
    ].join("\n");
  }
  if (hubIntegration) {
    const payloadType = capture.commandType === "macro" ? "send_macro_key" : capture.commandType === "favorite" ? "send_favorite_key" : "send_assigned_key";
    const deviceKey = capture.commandType === "favorite" ? "device_id" : "activity_id";
    return [
      "action: remote.send_command",
      "target:",
      `  entity_id: ${entityId}`,
      "data:",
      "  command:",
      `    - type:${payloadType}`,
      `    - ${deviceKey}:${capture.deviceId}`,
      `    - key_id:${capture.commandId}`
    ].join("\n");
  }
  return [
    "action: remote.send_command",
    "target:",
    `  entity_id: ${entityId}`,
    "data:",
    `  command: ${capture.commandId}`,
    `  device: ${capture.deviceId}`
  ].join("\n");
}
function automationAssistButtonYaml(capture, entityId, hubIntegration) {
  if (!capture || !entityId) return "";
  const kind = capture.kind || "button";
  const label = capture.label || str().assist.automationAssistName;
  const icon = kind === "activity" ? "mdi:television-classic" : kind === "power" ? "mdi:power" : capture.commandType === "favorite" ? "mdi:star" : capture.commandType === "macro" ? "mdi:cogs" : capture.icon || "mdi:remote";
  const serviceYaml = automationAssistRemoteYaml(capture, entityId, hubIntegration).split("\n").map((line) => `  ${line}`).join("\n");
  return [
    "type: button",
    `name: ${yamlScalar(label)}`,
    `icon: ${icon}`,
    "tap_action:",
    "  action: perform-action",
    "  perform_" + serviceYaml.substring(2),
    "hold_action:",
    "  action: none"
  ].join("\n");
}
function automationAssistNotificationBody(capture, entityId, hubIntegration, fallbackActivityName) {
  if (!capture) return "";
  const kind = capture.kind || "button";
  const notify = str().assist.notification;
  const activityName = capture.activityName || fallbackActivityName || str().assist.unknown;
  const label = capture.label ?? "";
  const eventLabel = kind === "button" ? capture.deviceMode ? notify.eventCommand(label) : notify.eventButton(label) : kind === "activity" ? notify.eventActivity(label) : notify.eventOther(label);
  const buttonYaml = automationAssistButtonYaml(capture, entityId, hubIntegration);
  const remoteYaml = automationAssistRemoteYaml(capture, entityId, hubIntegration);
  return [
    "---",
    "",
    capture.deviceMode ? notify.headerDevice(
      capture.deviceName || str().assist.unknownDevice,
      eventLabel
    ) : notify.header(activityName, eventLabel),
    "",
    "---",
    notify.lovelaceHeading,
    "",
    notify.lovelaceCopy,
    "```yaml",
    buttonYaml,
    "```",
    notify.serviceHeading,
    "",
    notify.serviceCopy,
    "```yaml",
    remoteYaml,
    "```"
  ].join("\n");
}

// remote-card/src/state/automation-assist-controller.ts
function normalizeHubMac(value) {
  if (!value) return null;
  const normalized = String(value).replace(/[^a-fA-F0-9]/g, "").toUpperCase();
  if (!normalized || normalized.length < 6) return null;
  return normalized;
}
function parseMqttPayload(payload) {
  if (payload == null) return null;
  if (typeof payload === "object") return payload;
  try {
    return JSON.parse(String(payload));
  } catch (e6) {
    return null;
  }
}
var AutomationAssistController = class {
  constructor(host) {
    this.active = false;
    this.capture = null;
    this.statusMessage = null;
    // MQTT discovery state
    this.mqttMatch = false;
    this.mqttPayload = null;
    this.mqttDeviceName = null;
    this.mqttCommandName = null;
    this.mqttExisting = false;
    this.discoveryCreated = false;
    this.discoveryWorking = false;
    this.discoveryDeviceId = null;
    // Modal state (the Lit card renders from these)
    this.modalOpen = false;
    this.modalDeviceId = null;
    this.modalActivityChecked = false;
    this.hubMac = null;
    this.hubMacDetecting = false;
    this.mqttUnsub = null;
    this.mqttTopic = null;
    // The current subscription, set BEFORE subscribeMessage resolves (HA acks
    // it a round trip later). A render in that window must not subscribe
    // again, and a subscription that resolves after being superseded is
    // cancelled on arrival and never delivers (CR-F4a-2).
    this.mqttToken = null;
    this.mqttLookupId = 0;
    this.mqttDeviceNames = /* @__PURE__ */ new Map();
    this.mqttDeviceCommands = /* @__PURE__ */ new Map();
    this.mqttRequestQueue = Promise.resolve();
    this.mqttPublishQueue = Promise.resolve();
    this.discoveryIds = /* @__PURE__ */ new Set();
    // Activity-change baseline (drives capture of activity switches)
    this.lastActivityLabel = null;
    this.lastActivityId = null;
    this.host = host;
  }
  // ---------- session (per-tab, shared across card instances) ----------
  sessionState() {
    const win2 = window;
    if (!win2[AUTOMATION_ASSIST_SESSION_KEY]) {
      win2[AUTOMATION_ASSIST_SESSION_KEY] = {
        hideMqttModal: false,
        discoveryDeviceIds: /* @__PURE__ */ new Set(),
        activityTriggersCreated: false
      };
    }
    return win2[AUTOMATION_ASSIST_SESSION_KEY];
  }
  activityTriggersCreatedInSession() {
    return this.sessionState().activityTriggersCreated;
  }
  // ---------- capture lifecycle ----------
  ensureCaptureStarted() {
    if (!this.host.assistEnabled()) return false;
    if (this.host.isEditMode()) return false;
    if (!this.active) {
      this.setActive(true);
    }
    return this.active;
  }
  primeActivityBaseline() {
    const currentLabel = this.host.currentActivityLabel();
    const currentId = this.host.currentActivityId();
    this.lastActivityLabel = currentLabel;
    this.lastActivityId = Number.isFinite(Number(currentId)) ? Number(currentId) : null;
  }
  resetActivityBaseline() {
    this.lastActivityLabel = null;
    this.lastActivityId = null;
  }
  setActive(active) {
    const next = !!active;
    if (this.active === next) return;
    this.active = next;
    if (!next) {
      this.capture = null;
      this.mqttMatch = false;
      this.mqttPayload = null;
      this.mqttDeviceName = null;
      this.mqttCommandName = null;
      this.mqttExisting = false;
      this.discoveryCreated = false;
      this.discoveryWorking = false;
      this.discoveryDeviceId = null;
      this.statusMessage = null;
      this.unsubscribeMqtt();
      this.closeMqttModal();
    } else {
      this.statusMessage = null;
      this.primeActivityBaseline();
      this.syncMqtt();
    }
    this.host.onChange();
  }
  resetCaptureSideState() {
    this.mqttMatch = false;
    this.mqttPayload = null;
    this.mqttDeviceName = null;
    this.mqttCommandName = null;
    this.mqttExisting = false;
    this.discoveryCreated = false;
    this.discoveryWorking = false;
    this.discoveryDeviceId = null;
    this.statusMessage = null;
  }
  recordActivityChange(params) {
    if (!this.ensureCaptureStarted()) return;
    const id = Number(params.activityId);
    const resolvedId = Number.isFinite(id) ? id : null;
    const poweredOff = !!params.poweredOff;
    const label = poweredOff ? str().card.poweredOff : String(params.activityName || str().assist.activityFallbackLabel);
    this.capture = {
      label,
      activityId: resolvedId,
      activityName: poweredOff ? str().card.poweredOff : String(params.activityName || label),
      kind: poweredOff ? "power" : "activity"
    };
    this.resetCaptureSideState();
    this.host.onChange();
    this.notifyCapture();
  }
  recordClick(params) {
    if (!this.ensureCaptureStarted()) return;
    const command = Number(params.commandId);
    if (!Number.isFinite(command)) return;
    if (params.deviceMode) {
      const device = Number(params.deviceId);
      if (!Number.isFinite(device)) return;
      this.capture = {
        label: String(params.label ?? str().assist.buttonFallback),
        commandId: command,
        deviceId: device,
        commandType: params.commandType ?? "assigned",
        icon: params.icon ? String(params.icon) : null,
        deviceMode: true,
        deviceName: String(
          params.deviceName || str().assist.deviceFallback(device)
        ),
        kind: "button"
      };
      this.resetCaptureSideState();
      this.host.onChange();
      this.notifyCapture();
      return;
    }
    const commandType = params.commandType ?? "assigned";
    const resolvedDevice = commandType === "favorite" || commandType === "macro" ? params.deviceId != null ? Number(params.deviceId) : this.host.currentActivityId() : this.host.resolveCommandDeviceId(command, params.deviceId ?? null);
    if (resolvedDevice == null || !Number.isFinite(Number(resolvedDevice))) {
      return;
    }
    const activityName = this.host.activityNameForId(resolvedDevice) || this.host.currentActivityLabel() || str().assist.unknown;
    this.capture = {
      label: String(params.label ?? str().assist.buttonFallback),
      commandId: command,
      deviceId: Number(resolvedDevice),
      commandType,
      icon: params.icon ? String(params.icon) : null,
      activityName,
      kind: "button"
    };
    this.resetCaptureSideState();
    this.host.onChange();
    this.notifyCapture();
  }
  /**
   * Feed the current activity state from each hass update; detects activity
   * switches against the baseline and records them as captures (the legacy
   * card ran this block inside _update()).
   */
  observeActivityState(params) {
    const current = params.currentLabel;
    if (!params.unavailable && this.host.assistEnabled() && this.lastActivityLabel != null && current !== this.lastActivityLabel) {
      if (isPoweredOffLabel(current)) {
        this.recordActivityChange({
          activityId: this.lastActivityId,
          activityName: str().card.poweredOff,
          poweredOff: true
        });
      } else {
        this.recordActivityChange({
          activityId: params.activityId,
          activityName: current,
          poweredOff: false
        });
      }
    }
    if (params.unavailable) {
      this.resetActivityBaseline();
    } else {
      this.lastActivityLabel = current;
      this.lastActivityId = params.activityId;
    }
  }
  // ---------- notification ----------
  remoteYaml() {
    return automationAssistRemoteYaml(
      this.capture,
      this.host.entityId(),
      this.host.isHubIntegration()
    );
  }
  buttonYaml() {
    return automationAssistButtonYaml(
      this.capture,
      this.host.entityId(),
      this.host.isHubIntegration()
    );
  }
  notifyCapture() {
    if (!this.host.assistEnabled()) return;
    if (!this.host.getHass()) return;
    const capture = this.capture;
    const body = automationAssistNotificationBody(
      capture,
      this.host.entityId(),
      this.host.isHubIntegration(),
      this.host.activityNameForId(capture?.deviceId) || this.host.currentActivityLabel() || ""
    );
    if (!body) return;
    void this.host.callService("persistent_notification", "create", {
      title: str().assist.notification.title,
      message: body
    });
  }
  // ---------- status / modal view state ----------
  /** The status line under the assist label (legacy _updateAutomationAssistUI). */
  statusText() {
    if (!this.active) {
      return this.host.isEditMode() ? str().assist.exitEditMode : str().assist.waiting;
    }
    if (this.statusMessage) return this.statusMessage;
    if (this.capture) return str().assist.captured(String(this.capture.label ?? ""));
    return str().assist.waiting;
  }
  /** Derived modal content (legacy _updateAutomationAssistModalUI). */
  modalViewState() {
    const isActive = this.active;
    const mqttSupported = this.mqttSupported();
    const payload = this.mqttPayload;
    const deviceId = Number(payload?.device_id);
    const commandId = Number(payload?.key_id);
    const deviceName = this.mqttDeviceName || (Number.isFinite(deviceId) ? str().assist.deviceFallback(deviceId) : str().assist.unknownDevice);
    const commandName = this.mqttCommandName || (Number.isFinite(commandId) ? str().assist.commandFallback(commandId) : null);
    const lines = [str().assist.detectedDevice(deviceName)];
    if (commandName) lines.push(str().assist.lastCommand(commandName));
    if (this.mqttExisting) lines.push(str().assist.existingTriggers);
    const createLabel = this.discoveryWorking ? str().assist.working : this.discoveryCreated ? str().assist.triggersReady : str().assist.createTriggers;
    return {
      open: this.modalOpen,
      showActivityRow: !this.sessionState().activityTriggersCreated,
      text: lines.join(" "),
      showStart: !isActive,
      showCreate: mqttSupported && isActive,
      createLabel,
      createDisabled: this.discoveryWorking || this.discoveryCreated || !this.mqttAvailable()
    };
  }
  // ---------- MQTT plumbing ----------
  mqttSupported() {
    return this.host.isX2();
  }
  mqttAvailable() {
    return this.mqttSupported() && this.active && Boolean(this.hubMac) && !this.discoveryCreated && !this.discoveryWorking && this.mqttReady();
  }
  mqttReady() {
    if (!this.host.isHubIntegration()) return true;
    return this.host.hubQueueIdle();
  }
  safeUnsubscribe(unsubscribe) {
    if (typeof unsubscribe !== "function") return;
    try {
      const maybePromise = unsubscribe();
      if (maybePromise && typeof maybePromise.catch === "function") {
        maybePromise.catch(() => {
        });
      }
    } catch (e6) {
    }
  }
  ensureHubMac() {
    const hass = this.host.getHass();
    if (!hass || !this.host.entityId()) return;
    if (this.hubMac || this.hubMacDetecting) return;
    const attrMac = normalizeHubMac(this.host.hubMacAttribute());
    if (attrMac) {
      this.hubMac = attrMac;
      return;
    }
    if (!this.host.isHubIntegration()) return;
    if (!hass.connection?.subscribeMessage) return;
    this.hubMacDetecting = true;
    const topic = "activity/+/list";
    let timeoutId = null;
    let unsub = null;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      const unsubscribe = unsub;
      unsub = null;
      this.safeUnsubscribe(unsubscribe);
      this.hubMacDetecting = false;
      this.host.onChange();
      this.syncMqtt();
    };
    hass.connection.subscribeMessage(
      (msg) => {
        const topicMatch = String(msg?.topic || "").match(
          /^activity\/([^/]+)\/list$/
        );
        const normalized = topicMatch?.[1] ? normalizeHubMac(topicMatch[1]) : null;
        if (!normalized) return;
        this.hubMac = normalized;
        finish();
      },
      { type: "mqtt/subscribe", topic }
    ).then((unsubscribe) => {
      unsub = unsubscribe;
      this.host.requestHubBasicData();
      timeoutId = setTimeout(() => finish(), 4e3);
    }).catch(() => {
      finish();
    });
  }
  syncMqtt() {
    if (!this.host.assistEnabled()) {
      this.unsubscribeMqtt();
      return;
    }
    if (!this.active) {
      this.unsubscribeMqtt();
      return;
    }
    if (!this.mqttSupported()) {
      this.unsubscribeMqtt();
      return;
    }
    if (!this.mqttReady()) {
      return;
    }
    this.ensureHubMac();
    const mac = this.hubMac;
    if (!mac) return;
    const topic = `${mac}/up`;
    if (this.mqttTopic === topic && this.mqttToken) return;
    this.unsubscribeMqtt();
    const hass = this.host.getHass();
    if (!hass?.connection?.subscribeMessage) return;
    this.mqttTopic = topic;
    const token = /* @__PURE__ */ Symbol("mqtt-subscription");
    this.mqttToken = token;
    hass.connection.subscribeMessage((msg) => {
      if (this.mqttToken === token) this.handleMqtt(msg);
    }, {
      type: "mqtt/subscribe",
      topic
    }).then((unsub) => {
      if (this.mqttToken === token) this.mqttUnsub = unsub;
      else this.safeUnsubscribe(unsub);
    }).catch(() => {
      if (this.mqttToken !== token) return;
      this.mqttToken = null;
      this.mqttTopic = null;
    });
  }
  unsubscribeMqtt() {
    this.mqttToken = null;
    if (this.mqttUnsub) {
      const unsubscribe = this.mqttUnsub;
      this.mqttUnsub = null;
      this.safeUnsubscribe(unsubscribe);
    }
    this.mqttTopic = null;
  }
  /** Legacy behavior kept: no automatic trigger-exists detection. */
  mqttTriggerExists(_payload, _topic) {
    return false;
  }
  // ---------- modal ----------
  shouldSuppressMqttModal(deviceId) {
    const session = this.sessionState();
    if (session.hideMqttModal) return true;
    return session.discoveryDeviceIds.has(deviceId);
  }
  openMqttModal(deviceId) {
    if (!Number.isFinite(deviceId)) return;
    if (this.shouldSuppressMqttModal(deviceId)) return;
    this.modalDeviceId = deviceId;
    this.modalOpen = true;
    this.modalActivityChecked = false;
    this.host.onChange();
  }
  closeMqttModal() {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.host.onChange();
  }
  /** The "don't show again for this session" checkbox. */
  setModalOptOut(checked) {
    if (!checked) return;
    this.sessionState().hideMqttModal = true;
    this.closeMqttModal();
  }
  setModalActivityChecked(checked) {
    this.modalActivityChecked = !!checked;
  }
  // ---------- MQTT message handling ----------
  handleMqtt(msg) {
    const payload = parseMqttPayload(msg?.payload);
    if (!payload) return;
    const deviceId = Number(payload.device_id);
    if (Number.isFinite(deviceId) && this.discoveryDeviceId !== deviceId) {
      this.discoveryDeviceId = deviceId;
      this.discoveryCreated = false;
      this.discoveryWorking = false;
    }
    this.mqttMatch = true;
    this.mqttPayload = payload;
    this.mqttDeviceName = null;
    this.mqttCommandName = null;
    this.mqttExisting = this.mqttTriggerExists(payload, this.mqttTopic);
    this.host.onChange();
    this.primeMqttMetadata(payload);
    this.openMqttModal(deviceId);
  }
  primeMqttMetadata(payload) {
    const mac = this.hubMac;
    if (!mac || !payload) return;
    const deviceId = Number(payload.device_id);
    const keyId = Number(payload.key_id);
    if (!Number.isFinite(deviceId) || !Number.isFinite(keyId)) return;
    const lookupId = this.mqttLookupId + 1;
    this.mqttLookupId = lookupId;
    void Promise.all([
      this.requestMqttDeviceName(mac, deviceId),
      this.requestMqttDeviceCommandName(mac, deviceId, keyId)
    ]).then(([deviceName, commandName]) => {
      if (this.mqttLookupId !== lookupId) return;
      if (deviceName) this.mqttDeviceName = deviceName;
      if (commandName) this.mqttCommandName = commandName;
      this.host.onChange();
    });
  }
  async requestMqttDeviceName(mac, deviceId) {
    const hass = this.host.getHass();
    if (!hass?.connection?.subscribeMessage) return null;
    if (!Number.isFinite(deviceId)) return null;
    const cacheKey = `${mac}:${deviceId}`;
    if (this.mqttDeviceNames.has(cacheKey)) {
      return this.mqttDeviceNames.get(cacheKey) ?? null;
    }
    const topic = `device/${mac}/list`;
    const requestTopic = `device/${mac}/list_request`;
    const payload = JSON.stringify({ data: "device_list" });
    return this.enqueueMqttRequest(
      () => new Promise((resolve) => {
        let timeoutId = null;
        let unsub = null;
        const finish = (name) => {
          if (timeoutId) clearTimeout(timeoutId);
          if (unsub) {
            const unsubscribe = unsub;
            unsub = null;
            this.safeUnsubscribe(unsubscribe);
          }
          if (name) {
            this.mqttDeviceNames.set(cacheKey, name);
          }
          resolve(name || null);
        };
        hass.connection.subscribeMessage(
          (msg) => {
            const data = parseMqttPayload(msg?.payload);
            const devices = Array.isArray(data?.data) ? data.data : [];
            const match = devices.find(
              (device) => Number(device?.device_id) === deviceId
            );
            finish(match?.device_name ? String(match.device_name) : null);
          },
          { type: "mqtt/subscribe", topic }
        ).then((unsubscribe) => {
          unsub = unsubscribe;
          void this.host.callService("mqtt", "publish", {
            topic: requestTopic,
            payload
          });
          timeoutId = setTimeout(() => finish(null), 4e3);
        }).catch(() => finish(null));
      })
    );
  }
  async requestMqttDeviceCommandName(mac, deviceId, keyId) {
    if (!Number.isFinite(keyId)) return null;
    const commands = await this.requestMqttDeviceCommands(mac, deviceId);
    if (!commands) return null;
    return commands.get(Number(keyId)) || null;
  }
  async requestMqttDeviceCommands(mac, deviceId) {
    const hass = this.host.getHass();
    if (!hass?.connection?.subscribeMessage) return null;
    if (!Number.isFinite(deviceId)) return null;
    const cacheKey = `${mac}:${deviceId}`;
    if (this.mqttDeviceCommands.has(cacheKey)) {
      return this.mqttDeviceCommands.get(cacheKey) ?? null;
    }
    const topic = `device/${mac}/keys_list`;
    const requestTopic = `device/${mac}/keys_request`;
    const payload = JSON.stringify({ data: { device_id: deviceId } });
    return this.enqueueMqttRequest(
      () => new Promise((resolve) => {
        let timeoutId = null;
        let unsub = null;
        const finish = (commands) => {
          if (timeoutId) clearTimeout(timeoutId);
          if (unsub) {
            const unsubscribe = unsub;
            unsub = null;
            this.safeUnsubscribe(unsubscribe);
          }
          if (commands) {
            this.mqttDeviceCommands.set(cacheKey, commands);
          }
          resolve(commands || null);
        };
        hass.connection.subscribeMessage(
          (msg) => {
            const data = parseMqttPayload(msg?.payload);
            if (Number(data?.device_id) !== deviceId) return;
            const keys = Array.isArray(data?.data) ? data.data : [];
            const commands = /* @__PURE__ */ new Map();
            keys.forEach((entry) => {
              const key = Number(entry?.key_id);
              if (!Number.isFinite(key)) return;
              const name = entry?.key_name ? String(entry.key_name) : null;
              if (name) commands.set(key, name);
            });
            finish(commands);
          },
          { type: "mqtt/subscribe", topic }
        ).then((unsubscribe) => {
          unsub = unsubscribe;
          void this.host.callService("mqtt", "publish", {
            topic: requestTopic,
            payload
          });
          timeoutId = setTimeout(() => finish(null), 4e3);
        }).catch(() => finish(null));
      })
    );
  }
  enqueueMqttRequest(task) {
    const run = async () => task();
    this.mqttRequestQueue = this.mqttRequestQueue.then(run, run);
    return this.mqttRequestQueue;
  }
  enqueueMqttPublish(task) {
    const run = async () => task();
    this.mqttPublishQueue = this.mqttPublishQueue.then(run, run);
    return this.mqttPublishQueue;
  }
  setStatus(text) {
    this.statusMessage = String(text ?? "");
    this.host.onChange();
  }
  // ---------- trigger discovery (the modal's Create button) ----------
  async createTriggers() {
    if (!this.mqttAvailable()) return;
    const mac = this.hubMac;
    const payload = this.mqttPayload;
    if (!mac || !payload) return;
    const deviceId = Number(payload.device_id);
    if (!Number.isFinite(deviceId)) return;
    this.discoveryWorking = true;
    this.host.onChange();
    try {
      const [deviceName, commands] = await Promise.all([
        this.requestMqttDeviceName(mac, deviceId),
        this.requestMqttDeviceCommands(mac, deviceId)
      ]);
      if (!commands || commands.size === 0) {
        this.setStatus(str().assist.noMqttCommands);
        return;
      }
      const deviceLabel = deviceName || str().assist.deviceFallback(deviceId);
      const topic = `${mac}/up`;
      const macLower = String(mac).toLowerCase();
      const macUpper = String(mac).toUpperCase();
      const session = this.sessionState();
      const allowActivityTriggers = !session.activityTriggersCreated;
      const includeActivityTriggers = allowActivityTriggers && this.modalActivityChecked;
      let createdCount = 0;
      let createdActivityCount = 0;
      for (const [keyId, commandName] of commands.entries()) {
        const payloadObj = { device_id: deviceId, key_id: Number(keyId) };
        if (!Number.isFinite(payloadObj.key_id)) continue;
        if (this.mqttTriggerExists(payloadObj, topic)) {
          continue;
        }
        const displayCommand = commandName || str().assist.commandFallback(payloadObj.key_id);
        const uniqueId = `sofabaton_${macLower}_d${deviceId}_k${payloadObj.key_id}`;
        if (this.discoveryIds.has(uniqueId)) continue;
        const subtype = `X2 ${deviceLabel} ${displayCommand}`;
        const config = {
          automation_type: "trigger",
          type: "button_short_press",
          subtype,
          payload: JSON.stringify(payloadObj),
          topic: `${macUpper}/up`,
          device: {
            identifiers: [`sofabaton_x2_remote_${deviceId}`],
            name: `X2 \u2192 ${deviceLabel}`,
            model: "X2",
            manufacturer: "Sofabaton"
          }
        };
        await this.enqueueMqttPublish(async () => {
          await this.host.callService("mqtt", "publish", {
            topic: `homeassistant/device_automation/${uniqueId}/config`,
            payload: JSON.stringify(config),
            retain: true
          });
          this.discoveryIds.add(uniqueId);
          await sleep(250);
        });
        createdCount += 1;
      }
      if (includeActivityTriggers) {
        const activityTopic = `activity/${macLower}/activity_control_up`;
        const activityDevice = {
          identifiers: ["sofabaton_x2_remote_activities"],
          name: "X2 \u2192 Activities",
          model: "X2",
          manufacturer: "Sofabaton"
        };
        const activities = this.host.activities();
        const activityEntries = activities.map((activity) => ({
          id: activity.id,
          name: activity.name,
          state: "on"
        }));
        activityEntries.push({
          id: 255,
          name: "Powered Off",
          state: "off"
        });
        for (const activity of activityEntries) {
          const activityId = Number(activity.id);
          if (!Number.isFinite(activityId)) continue;
          const payloadObj = { activity_id: activityId, state: activity.state };
          const uniqueId = `sofabaton_${macLower}_activity_${activityId}`;
          if (this.discoveryIds.has(uniqueId)) continue;
          const subtype = `X2 Activity ${activity.name}`;
          const config = {
            automation_type: "trigger",
            type: "button_short_press",
            subtype,
            payload: JSON.stringify(payloadObj),
            topic: activityTopic,
            device: activityDevice
          };
          await this.enqueueMqttPublish(async () => {
            await this.host.callService("mqtt", "publish", {
              topic: `homeassistant/device_automation/${uniqueId}/config`,
              payload: JSON.stringify(config),
              retain: true
            });
            this.discoveryIds.add(uniqueId);
            await sleep(250);
          });
          createdActivityCount += 1;
        }
        session.activityTriggersCreated = true;
      }
      this.discoveryCreated = true;
      this.discoveryDeviceId = deviceId;
      session.discoveryDeviceIds.add(deviceId);
      if (createdCount > 0 || createdActivityCount > 0) {
        const activityNote = includeActivityTriggers && createdActivityCount > 0 && createdCount > 0 ? str().assist.plusActivityTriggers(createdActivityCount) : "";
        const base = createdCount > 0 ? str().assist.createdTriggers(createdCount, deviceLabel) : str().assist.createdActivityTriggers(createdActivityCount);
        this.setStatus(`${base}${activityNote}`);
      } else {
        this.setStatus(str().assist.allTriggersExist(deviceLabel));
      }
    } finally {
      this.discoveryWorking = false;
      this.host.onChange();
    }
  }
  /** Call from disconnectedCallback (fixes the legacy MQTT subscription leak). */
  disconnected() {
    this.unsubscribeMqtt();
  }
};

// remote-card/src/sections/wire.ts
function primaryActionRef(handler) {
  return n6((el) => {
    if (!el) return;
    const node = el;
    node.__sbTrigger = handler;
    if (node.__sbActionWired) return;
    node.__sbActionWired = true;
    attachPrimaryAction(
      node,
      (ev) => node.__sbTrigger?.(ev),
      {
        fireHaptic: () => {
          node.dispatchEvent(
            new CustomEvent("haptic", {
              detail: "light",
              bubbles: true,
              composed: true
            })
          );
        }
      }
    );
  });
}
function listenersRef(wire) {
  return n6((el) => {
    if (!el) return;
    const node = el;
    if (node.__sbListenersWired) return;
    node.__sbListenersWired = true;
    wire(node);
  });
}

// remote-card/src/sections/activity-row.ts
function renderActivityRow(params) {
  const itemTag = s4(selectItemTagName());
  const options = params.unavailable ? [] : params.options;
  const optionObjects = options.map(
    (opt) => typeof opt === "string" ? { value: opt, label: opt } : opt
  );
  const wireSelectEvents = listenersRef((el) => {
    el.addEventListener("selected", params.onSelect);
    el.addEventListener("change", params.onSelect);
    selectOpenEvents().forEach((eventName) => {
      el.addEventListener(eventName, () => params.onMenuOpened(), true);
    });
    selectCloseEvents().forEach((eventName) => {
      el.addEventListener(eventName, () => params.onMenuClosed(), true);
    });
    el.addEventListener("change", () => params.onMenuClosed(), true);
    el.addEventListener("blur", () => params.onMenuClosed(), true);
  });
  const toggle = params.modeToggle ? b2`
        <button
          type="button"
          class="sb-mode-toggle"
          aria-label=${params.modeToggle.ariaLabel}
          title=${params.modeToggle.ariaLabel}
          .disabled=${params.unavailable}
          @click=${(ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    params.modeToggle.onToggle();
  }}
        >
          <ha-icon icon=${params.modeToggle.icon}></ha-icon>
        </button>
      ` : A;
  return b2`
    <div
      class="activityRow${params.modeToggle ? " activityRow--with-toggle" : ""}${params.menuOpen ? " activityRow--menu-open" : ""}"
      style=${params.visible ? "" : "display: none !important;"}
      ${params.rowRef ? n6(params.rowRef) : A}
    >
      ${toggle}
      <ha-select
        class="sb-activity-select"
        .label=${params.selectLabel}
        .hass=${params.hass}
        .value=${params.unavailable ? "" : selectValueCompat(params.resolvedValue, optionObjects)}
        .disabled=${params.unavailable || params.disabled}
        ${wireSelectEvents}
      >
        ${c6(
    optionObjects,
    (option) => option.value,
    (option) => u3`
            <${itemTag} .value=${option.value}>${option.label}</${itemTag}>
          `
  )}
      </ha-select>
      <div
        class="loadIndicator${params.loading ? " is-loading" : ""}"
        ${params.loadIndicatorRef ? n6(params.loadIndicatorRef) : A}
      ></div>
    </div>
  `;
}

// remote-card/src/components/sb-key-button.ts
var CONTROL_CSS = `
  :host {
    display: block;
    min-width: 0;
  }

  .sb-key-control {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 100%;
    padding: 0 var(--sb-control-padding-inline, 10px);
    border-radius: var(
      --sb-control-radius,
      var(--sb-group-radius, var(--ha-card-border-radius, 18px))
    );
    border: var(--sb-control-border-width, var(--ha-card-border-width, 1px)) solid
      var(--sb-control-border-color, var(--ha-card-border-color, var(--divider-color)));
    background: var(
      --sb-control-background,
      var(--ha-card-background, var(--card-background-color, var(--primary-background-color)))
    );
    box-shadow: var(--sb-control-box-shadow, var(--ha-card-box-shadow, none));
    color: inherit;
    font: inherit;
    font-size: var(--sb-control-font-size, inherit);
    text-align: center;
    cursor: pointer;
    position: relative;
    z-index: 1;
    overflow: hidden;
    -webkit-tap-highlight-color: transparent;
    /* Holding a button (long press) must not open the iOS callout or
       start a text selection. */
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }

  .sb-key-control::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 0;
    border-radius: inherit;
    /* Hover / press overlay derived from the theme's text colour via
       color-mix: works for any colour syntax and for card-level themes.
       The rgba(var(--rgb-primary-text-color)) form only worked for hex
       themes, and HA's base hardcodes --rgb-primary-text-color to dark
       (33,33,33), so dark themes got an invisible dark-on-dark overlay. */
    background: var(--sb-overlay-hover, color-mix(in srgb, var(--primary-text-color, #000) 10%, transparent));
    opacity: 0;
    pointer-events: none;
    transition: opacity 120ms ease;
  }

  @media (hover: hover) {
    .sb-key-control:not(:disabled):hover::before {
      opacity: 1;
    }
  }

  .sb-key-control:not(:disabled):active::before {
    background: var(--sb-overlay-press, color-mix(in srgb, var(--primary-text-color, #000) 18%, transparent));
    opacity: 1;
  }

  .sb-key-control:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--primary-color, #03a9f4) 55%, transparent);
    outline-offset: -2px;
  }

  .sb-key-control:disabled {
    cursor: default;
  }

  .sb-key-control__icon,
  .sb-key-control__trailing-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.2em;
    height: 1.2em;
    line-height: 1;
    flex: 0 0 auto;
    --mdc-icon-size: 1.2em;
    color: var(--sb-key-label-color, var(--primary-color));
    position: relative;
    z-index: 1;
  }

  /* A trailing affordance must not take width away from the label. Keep it
     pinned to the logical inline end (right in LTR, left in RTL), while the
     label reserves only the icon's footprint inside its own full-width box. */
  .sb-key-control__trailing-icon {
    position: absolute;
    inset-inline-end: 8px;
    top: 50%;
    transform: translateY(-50%);
  }

  .sb-key-control__label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    position: relative;
    z-index: 1;
    /* Text on keys reads as part of the same control language as the
       icons, so it shares their colour (the icon rule above). */
    color: var(--sb-key-label-color, var(--primary-color));
  }

  .sb-key-control--with-trailing-icon .sb-key-control__label {
    box-sizing: border-box;
    width: 100%;
    padding-inline-end: 1.2em;
  }

  [hidden] {
    display: none !important;
  }
`;
var sharedControlSheet = null;
function installControlStyles(root) {
  if (typeof CSSStyleSheet !== "undefined" && "replaceSync" in CSSStyleSheet.prototype && "adoptedStyleSheets" in root) {
    if (!sharedControlSheet) {
      sharedControlSheet = new CSSStyleSheet();
      sharedControlSheet.replaceSync(CONTROL_CSS);
    }
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sharedControlSheet];
    return;
  }
  const style = document.createElement("style");
  style.textContent = CONTROL_CSS;
  root.appendChild(style);
}
var BaseElement = globalThis.HTMLElement ?? class {
};
var SbKeyButton = class extends BaseElement {
  constructor() {
    super(...arguments);
    this._control = null;
    this._iconEl = null;
    this._trailingIconEl = null;
    this._labelEl = null;
    this._label = "";
    this._icon = null;
    this._trailingIcon = null;
    this._accessibilityLabel = "";
    this._color = null;
    this._sizeVar = null;
    this._disabled = false;
    this._wired = false;
    this._holdRepeat = false;
    this._longPress = false;
    /**
     * Long press: while holdRepeat is on, pressing and holding repeats the
     * trigger (first after HOLD_REPEAT_DELAY_MS, then every
     * HOLD_REPEAT_INTERVAL_MS). The release tap of a hold that repeated is
     * suppressed so letting go never sends one more command.
     */
    this._hold = new HoldRepeatTimer((repeatIndex) => this.repeatTrigger(repeatIndex));
    /**
     * Hub long-press binding: while longPress is on (and holdRepeat is not,
     * hold-to-repeat wins that collision), holding fires the long-press
     * trigger exactly once at LONG_PRESS_HOLD_MS. The release tap of a hold
     * that fired is suppressed, so letting go never also sends the short
     * press.
     */
    this._longHold = new LongPressTimer(() => this.longPressTrigger());
    /** Called on a primary pointer action, keyboard activation, or hold repeat. */
    this.onTrigger = null;
  }
  set label(value) {
    this._label = String(value ?? "");
    this.syncContent();
  }
  set icon(value) {
    this._icon = value ? String(value) : null;
    this.syncContent();
  }
  set trailingIcon(value) {
    this._trailingIcon = value ? String(value) : null;
    this.syncContent();
  }
  set accessibilityLabel(value) {
    this._accessibilityLabel = String(value ?? "");
    this.syncContent();
  }
  set color(value) {
    this._color = value ? String(value) : null;
    if (this._color) {
      this.style.setProperty("--sb-color", this._color);
      this.style.setProperty("--sb-control-background", this._color);
    } else {
      this.style.removeProperty("--sb-color");
      this.style.removeProperty("--sb-control-background");
    }
  }
  /** CSS var applied to the native control's icon/name. */
  set sizeVar(value) {
    this._sizeVar = value ? String(value) : null;
    if (this._sizeVar) {
      this.style.setProperty("--sb-control-font-size", `var(${this._sizeVar})`);
    } else {
      this.style.removeProperty("--sb-control-font-size");
    }
  }
  set disabled(value) {
    this._disabled = Boolean(value);
    if (this._control) this._control.disabled = this._disabled;
    if (this._disabled) {
      this._hold.stop();
      this._longHold.stop();
    }
  }
  /** Enable long press (hold-to-repeat) on this control. */
  set holdRepeat(value) {
    this._holdRepeat = Boolean(value);
    if (!this._holdRepeat) this._hold.stop();
  }
  get holdRepeat() {
    return this._holdRepeat;
  }
  /**
   * Enable the hub long-press binding on this control. Ignored while
   * holdRepeat is on: a hold can only mean one thing, and the explicit
   * hold-to-repeat opt-in beats the transparent binding.
   */
  set longPress(value) {
    this._longPress = Boolean(value);
    if (!this._longPress) this._longHold.stop();
  }
  get longPress() {
    return this._longPress;
  }
  get disabled() {
    return this._disabled;
  }
  fireHaptic() {
    this.dispatchEvent(
      new CustomEvent("haptic", {
        detail: "light",
        bubbles: true,
        composed: true
      })
    );
  }
  trigger(ev) {
    if (this._disabled || this.classList.contains("disabled")) return;
    if (this._hold.consumeFired()) return;
    if (this._longHold.consumeFired()) return;
    this.onTrigger?.(ev);
  }
  repeatTrigger(repeatIndex) {
    if (this._disabled || this.classList.contains("disabled")) {
      this._hold.stop();
      return;
    }
    if (repeatIndex === 1) this.fireHaptic();
    this.onTrigger?.(new CustomEvent(HOLD_REPEAT_EVENT_TYPE, { detail: repeatIndex }));
  }
  longPressTrigger() {
    if (this._disabled || this.classList.contains("disabled")) {
      this._longHold.stop();
      return;
    }
    this.fireHaptic();
    this.onTrigger?.(new CustomEvent(LONG_PRESS_EVENT_TYPE));
  }
  onHoldPointerDown(ev) {
    if (this._disabled || this.classList.contains("disabled")) return;
    if (ev.isPrimary === false || typeof ev.button === "number" && ev.button !== 0) return;
    if (this._holdRepeat) {
      this._hold.start();
    } else if (this._longPress) {
      this._longHold.start();
    }
  }
  onHoldPointerEnd(ev) {
    this._hold.stop();
    this._longHold.stop();
    if (ev.type !== "pointerup") {
      this._hold.consumeFired();
      this._longHold.consumeFired();
    }
  }
  syncContent() {
    if (!this._control || !this._iconEl || !this._trailingIconEl || !this._labelEl) return;
    if (this._icon) {
      this._iconEl.setAttribute("icon", this._icon);
      this._iconEl.hidden = false;
    } else {
      this._iconEl.removeAttribute("icon");
      this._iconEl.hidden = true;
    }
    if (this._trailingIcon) {
      this._trailingIconEl.setAttribute("icon", this._trailingIcon);
      this._trailingIconEl.hidden = false;
    } else {
      this._trailingIconEl.removeAttribute("icon");
      this._trailingIconEl.hidden = true;
    }
    this._control.classList.toggle(
      "sb-key-control--with-trailing-icon",
      Boolean(this._trailingIcon)
    );
    this._labelEl.textContent = this._label;
    this._labelEl.hidden = !this._label;
    this._control.setAttribute(
      "aria-label",
      // An unresolved Shortcuts slot has neither; the fallback is localized
      // like every other name (CR-F4b-11).
      this._accessibilityLabel || this._label || str().assist.buttonFallback
    );
  }
  connectedCallback() {
    if (this._wired) return;
    this._wired = true;
    const root = this.attachShadow({ mode: "open" });
    installControlStyles(root);
    const control = document.createElement("button");
    control.type = "button";
    control.className = "sb-key-control";
    control.disabled = this._disabled;
    const icon = document.createElement("ha-icon");
    icon.className = "sb-key-control__icon";
    const label = document.createElement("span");
    label.className = "sb-key-control__label";
    const trailingIcon = document.createElement("ha-icon");
    trailingIcon.className = "sb-key-control__trailing-icon";
    control.append(icon, label, trailingIcon);
    root.appendChild(control);
    this._control = control;
    this._iconEl = icon;
    this._trailingIconEl = trailingIcon;
    this._labelEl = label;
    this.syncContent();
    this.addEventListener("pointerdown", (ev) => this.onHoldPointerDown(ev), {
      capture: true
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"]) {
      this.addEventListener(type, (ev) => this.onHoldPointerEnd(ev), { capture: true });
    }
    control.addEventListener("contextmenu", (ev) => {
      if (this._holdRepeat || this._longPress) ev.preventDefault();
    });
    attachPrimaryAction([this, control], (ev) => this.trigger(ev), {
      fireHaptic: () => this.fireHaptic()
    });
  }
  disconnectedCallback() {
    this._hold.stop();
    this._longHold.stop();
  }
};
if (!customElements.get("sb-key-button")) {
  customElements.define("sb-key-button", SbKeyButton);
}

// remote-card/src/sections/key-groups.ts
function keyFaceLabel(spec) {
  return spec.label;
}
function keyAccessibleLabel(spec) {
  if (spec.glyphFace) return str().keys[spec.key] ?? spec.label;
  return automationAssistLabelForKey(spec.key, spec.color ? spec.key : spec.label);
}
var X2_ONLY_KEY_IDS = /* @__PURE__ */ new Set([
  ID.C,
  ID.B,
  ID.A,
  ID.EXIT,
  ID.DVR,
  ID.PLAY,
  ID.GUIDE,
  ...NUMPAD_KEY_IDS
]);
var DPAD_KEYS = [
  { key: "up", id: ID.UP, cmd: ID.UP, label: "", icon: "mdi:chevron-up", extraClass: "area-up" },
  { key: "left", id: ID.LEFT, cmd: ID.LEFT, label: "", icon: "mdi:chevron-left", extraClass: "area-left" },
  // Language-neutral filled circle instead of a localized "OK" label; the
  // assist capture label still resolves to str().keys.ok via the key fallback.
  { key: "ok", id: ID.OK, cmd: ID.OK, label: "", icon: "mdi:circle", extraClass: "area-ok okKey", size: "big" },
  { key: "right", id: ID.RIGHT, cmd: ID.RIGHT, label: "", icon: "mdi:chevron-right", extraClass: "area-right" },
  { key: "down", id: ID.DOWN, cmd: ID.DOWN, label: "", icon: "mdi:chevron-down", extraClass: "area-down" }
];
function dpadKeySpec(key) {
  return DPAD_KEYS.find((spec) => spec.key === key);
}
var NUMPAD_KEYS = [
  { key: "num1", id: ID.NUM_1, cmd: ID.NUM_1, label: "1", icon: "", size: "small" },
  { key: "num2", id: ID.NUM_2, cmd: ID.NUM_2, label: "2", icon: "", size: "small" },
  { key: "num3", id: ID.NUM_3, cmd: ID.NUM_3, label: "3", icon: "", size: "small" },
  { key: "num4", id: ID.NUM_4, cmd: ID.NUM_4, label: "4", icon: "", size: "small" },
  { key: "num5", id: ID.NUM_5, cmd: ID.NUM_5, label: "5", icon: "", size: "small" },
  { key: "num6", id: ID.NUM_6, cmd: ID.NUM_6, label: "6", icon: "", size: "small" },
  { key: "num7", id: ID.NUM_7, cmd: ID.NUM_7, label: "7", icon: "", size: "small" },
  { key: "num8", id: ID.NUM_8, cmd: ID.NUM_8, label: "8", icon: "", size: "small" },
  { key: "num9", id: ID.NUM_9, cmd: ID.NUM_9, label: "9", icon: "", size: "small" },
  { key: "numdash", id: ID.NUM_DASH, cmd: ID.NUM_DASH, label: "-", icon: "", size: "small" },
  { key: "num0", id: ID.NUM_0, cmd: ID.NUM_0, label: "0", icon: "", size: "small" },
  { key: "numenter", id: ID.NUM_ENTER, cmd: ID.NUM_ENTER, label: "E", icon: "", size: "small", glyphFace: true }
];
var NAV_KEYS = [
  { key: "back", id: ID.BACK, cmd: ID.BACK, label: "", icon: "mdi:arrow-u-left-top" },
  { key: "home", id: ID.HOME, cmd: ID.HOME, label: "", icon: "mdi:home" },
  { key: "menu", id: ID.MENU, cmd: ID.MENU, label: "", icon: "mdi:menu" }
];
var MID_KEYS = [
  { key: "volup", id: ID.VOL_UP, cmd: ID.VOL_UP, label: "", icon: "mdi:volume-plus", extraClass: "mid-btn mid-btn-volup" },
  { key: "voldn", id: ID.VOL_DOWN, cmd: ID.VOL_DOWN, label: "", icon: "mdi:volume-minus", extraClass: "mid-btn mid-btn-voldn" },
  // Language-neutral TV-guide glyph instead of the always-English "Guide"
  // text, which was the one label in the icon-only mid cluster and clipped
  // at narrow card widths. Like the OK key, the assist capture label still
  // resolves to the localized str().keys.guide via the key fallback.
  { key: "guide", id: ID.GUIDE, cmd: ID.GUIDE, label: "", icon: "mdi:television-guide", extraClass: "mid-btn mid-btn-guide" },
  { key: "mute", id: ID.MUTE, cmd: ID.MUTE, label: "", icon: "mdi:volume-mute", extraClass: "mid-btn mid-btn-mute" },
  { key: "chup", id: ID.CH_UP, cmd: ID.CH_UP, label: "", icon: "mdi:chevron-up", extraClass: "mid-btn mid-btn-chup" },
  { key: "chdn", id: ID.CH_DOWN, cmd: ID.CH_DOWN, label: "", icon: "mdi:chevron-down", extraClass: "mid-btn mid-btn-chdn" }
];
var MEDIA_KEYS = [
  { key: "rew", id: ID.REW, cmd: ID.REW, label: "", icon: "mdi:rewind", extraClass: "area-rew" },
  { key: "play", id: ID.PLAY, cmd: ID.PLAY, label: "", icon: "mdi:play", extraClass: "area-play" },
  { key: "fwd", id: ID.FWD, cmd: ID.FWD, label: "", icon: "mdi:fast-forward", extraClass: "area-fwd" },
  { key: "dvr", id: ID.DVR, cmd: ID.DVR, label: "DVR", icon: "", extraClass: "area-dvr" },
  { key: "pause", id: ID.PAUSE, cmd: ID.PAUSE, label: "", icon: "mdi:pause", extraClass: "area-pause" },
  { key: "exit", id: ID.EXIT, cmd: ID.EXIT, label: "EXIT", icon: "", extraClass: "area-exit" }
];
var COLOR_KEYS = [
  { key: "red", id: ID.RED, cmd: ID.RED, label: "", icon: "", color: "#d32f2f" },
  { key: "green", id: ID.GREEN, cmd: ID.GREEN, label: "", icon: "", color: "#388e3c" },
  { key: "yellow", id: ID.YELLOW, cmd: ID.YELLOW, label: "", icon: "", color: "#fbc02d" },
  { key: "blue", id: ID.BLUE, cmd: ID.BLUE, label: "", icon: "", color: "#1976d2" }
];
var ABC_KEYS = [
  { key: "a", id: ID.A, cmd: ID.A, label: "A", icon: "", size: "small" },
  { key: "b", id: ID.B, cmd: ID.B, label: "B", icon: "", size: "small" },
  { key: "c", id: ID.C, cmd: ID.C, label: "C", icon: "", size: "small" }
];
function renderKey(params, spec) {
  const isX2Only = X2_ONLY_KEY_IDS.has(spec.id);
  const layoutVisible = params.buttonVisibility && spec.key in params.buttonVisibility ? params.buttonVisibility[spec.key] : true;
  const shouldShow = isX2Only ? params.isX2 && layoutVisible : layoutVisible;
  if (!shouldShow) return A;
  const enabled = !params.disableAll && (params.editMode || params.isEnabled(spec.id));
  const wrapClassName = spec.color ? "key key--color" : `key key--${spec.size ?? "normal"} ${spec.extraClass ?? ""}`.trim();
  const accessibleLabel = keyAccessibleLabel(spec);
  return b2`
    <sb-key-button
      class="${wrapClassName}${enabled ? "" : " disabled"}"
      .label=${keyFaceLabel(spec)}
      .icon=${spec.icon || null}
      .accessibilityLabel=${accessibleLabel}
      .color=${spec.color ?? null}
      .sizeVar=${spec.color ? null : "--sb-key-font-size"}
      .disabled=${!enabled}
      .holdRepeat=${params.holdRepeatForKey(spec.key)}
      .longPress=${params.longPressForKey(spec)}
      .onTrigger=${(ev) => params.onKeyPress(spec, ev)}
    ></sb-key-button>
  `;
}
function renderTouchpadFace(params, touchpad, numpadOpen) {
  const off = (id) => !params.disableAll && !params.editMode && !params.isEnabled(id);
  const dead = params.disableAll || [ID.UP, ID.DOWN, ID.LEFT, ID.RIGHT, ID.OK].every(off);
  const hint = (dir, id, icon) => b2`<span class="tp-hint tp-hint--${dir}${off(id) ? " off" : ""}"><ha-icon icon=${icon} aria-hidden="true"></ha-icon></span>`;
  return b2`
    <div class="dpad-face dpad-face--touch" ?inert=${!touchpad.showing || numpadOpen}>
      <div
        class="dpad-touchpad${dead ? " off" : ""}"
        ${touchpad.padRef ? n6(touchpad.padRef) : A}
        tabindex=${dead ? "-1" : "0"}
        aria-disabled=${dead ? "true" : A}
        role="application"
        aria-roledescription=${str().editor.touchpad}
        aria-label=${touchpad.keyboardHint ? str().sidebar.touchpadKeyboard : str().sidebar.touchpadHelp}
        title=${touchpad.keyboardHint ? str().sidebar.touchpadKeyboard : A}
        @pointerdown=${touchpad.onPointerDown}
        @pointermove=${touchpad.onPointerMove}
        @pointerup=${touchpad.onPointerUp}
        @pointercancel=${touchpad.onPointerCancel}
        @lostpointercapture=${touchpad.onPointerCancel}
        @keydown=${touchpad.onKeydown}
        @contextmenu=${(ev) => ev.preventDefault()}
      >
        ${hint("up", ID.UP, "mdi:chevron-up")}${hint("down", ID.DOWN, "mdi:chevron-down")}
        ${hint("left", ID.LEFT, "mdi:chevron-left")}${hint("right", ID.RIGHT, "mdi:chevron-right")}
        <span class="tp-ok${off(ID.OK) ? " off" : ""}" aria-hidden="true"></span>
      </div>
    </div>
  `;
}
function renderDpad(params, visible, numpad = null, touchpad = null) {
  const ready = Boolean(numpad?.available);
  const touchOnly = !visible && Boolean(touchpad?.showing);
  if (!visible && !touchOnly) {
    if (!ready) return A;
    return b2`
      <div class="dpad dpad--numpad-only" ${numpad?.hostRef ? n6(numpad.hostRef) : A}>
        <div class="dpad-face dpad-face--numpad">
          ${NUMPAD_KEYS.map((k2) => renderKey(params, k2))}
        </div>
      </div>
    `;
  }
  const open = ready && Boolean(numpad?.open);
  const touchShowing = Boolean(touchpad?.showing);
  const className = [
    "dpad",
    ready ? "dpad--numpad-ready" : "",
    open ? "dpad--numpad-open" : "",
    touchShowing ? "dpad--touch" : ""
  ].filter(Boolean).join(" ");
  const onKeydown = (ev) => {
    if (!open || ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    numpad?.onClose?.(true);
  };
  const onFocusout = (ev) => {
    if (!open) return;
    const next = ev.relatedTarget;
    if (!next || ev.currentTarget.contains(next)) return;
    numpad?.onClose?.(false);
  };
  return b2`
    <div
      class=${className}
      ${numpad?.hostRef ? n6(numpad.hostRef) : A}
      @keydown=${ready ? onKeydown : null}
      @focusout=${ready ? onFocusout : null}
    >
      <div class="dpad-face dpad-face--keys" ?inert=${open || touchShowing} aria-hidden=${touchShowing ? "true" : A}>
        ${DPAD_KEYS.map((k2) => renderKey(params, k2))}
      </div>
      ${touchpad && (touchShowing || touchpad.toggle) ? renderTouchpadFace(params, touchpad, open) : A}
      ${touchpad?.toggle ? b2`
            <button
              type="button"
              class="dpad-touch-toggle"
              aria-label=${str().editor.touchpad}
              aria-pressed=${touchShowing ? "true" : "false"}
              ?inert=${open}
              @click=${() => touchpad.onToggle()}
            >
              <ha-icon icon=${touchShowing ? "mdi:gamepad-circle-outline" : "mdi:gesture-swipe"} aria-hidden="true"></ha-icon>
            </button>
          ` : A}
      ${ready ? b2`
            <div class="dpad-face dpad-face--numpad" ?inert=${!open}>
              ${NUMPAD_KEYS.map((k2) => renderKey(params, k2))}
            </div>
            <button
              type="button"
              class="dpad-numpad-toggle"
              aria-label=${str().editor.numpad}
              ?inert=${open}
              @click=${() => numpad.onOpen()}
            >
              <ha-icon icon="mdi:dialpad" aria-hidden="true"></ha-icon>
            </button>
          ` : A}
    </div>
  `;
}
function renderNavRow(params, visible) {
  if (!visible) return A;
  return b2`<div class="row3">${NAV_KEYS.map((k2) => renderKey(params, k2))}</div>`;
}
function renderMid(params, visible) {
  if (!visible) return A;
  const midState = midModeState({
    showVolume: params.showVolume,
    showChannel: params.showChannel,
    isX2: params.isX2
  });
  const className = [
    "mid",
    ...Object.entries(midState.classMap).filter(([, on]) => on).map(([name]) => name)
  ].join(" ");
  return b2`<div class=${className}>${MID_KEYS.map((k2) => renderKey(params, k2))}</div>`;
}
function renderMedia(params, visible) {
  if (!visible) return A;
  const mediaState = mediaModeState({
    isX2: params.isX2,
    showMedia: params.showMedia,
    showDvr: params.showDvr
  });
  const className = [
    "media",
    ...Object.entries(mediaState.classMap).filter(([, on]) => on).map(([name]) => name)
  ].join(" ");
  return b2`<div class=${className}>${MEDIA_KEYS.map((k2) => renderKey(params, k2))}</div>`;
}
function renderShortcutsRow(params, visible) {
  if (!visible) return A;
  return b2`
    <div class="row3 shortcuts">
      ${params.slots.map((slot) => {
    if (slot.icon == null) {
      return b2`
            <div
              class="key key--normal ${params.editMode ? "shortcut-ghost" : "shortcut-spacer"}"
              aria-hidden="true"
            ></div>
          `;
    }
    const enabled = !params.disableAll && (params.editMode || !slot.missing);
    return b2`
          <sb-key-button
            class="key key--normal shortcut-key${enabled ? "" : " disabled"}"
            .label=${""}
            .icon=${slot.icon}
            .accessibilityLabel=${slot.label}
            .sizeVar=${"--sb-key-font-size"}
            .disabled=${!enabled}
            .holdRepeat=${false}
            .onTrigger=${() => params.onPress(slot)}
          ></sb-key-button>
        `;
  })}
    </div>
  `;
}
function renderColors(params, visible) {
  if (!visible) return A;
  return b2`
    <div class="colors">
      <div class="colorsGrid">${COLOR_KEYS.map((k2) => renderKey(params, k2))}</div>
    </div>
  `;
}
function renderAbc(params, visible) {
  if (!visible) return A;
  return b2`
    <div class="abc">
      <div class="abcGrid">${ABC_KEYS.map((k2) => renderKey(params, k2))}</div>
    </div>
  `;
}

// remote-card/src/remote-card-render-models.ts
function drawerCommandType(type) {
  if (type === "macros") return "macro";
  if (type === "favorites") return "favorite";
  return "assigned";
}
function drawerButtonModel(item, type, fallbackDeviceId) {
  return {
    label: item?.name || str().assist.unknown,
    commandId: Number(item?.command_id ?? item?.id),
    deviceId: Number(item?.device_id ?? item?.device ?? fallbackDeviceId),
    icon: item?.icon ? String(item.icon) : null,
    commandType: drawerCommandType(type)
  };
}
function customFavoriteButtonModel(favorite, fallbackDeviceId) {
  const commandId = Number(favorite?.command_id);
  const explicitDeviceId = favorite?.device_id != null ? Number(favorite.device_id) : null;
  const deviceId = explicitDeviceId != null ? explicitDeviceId : Number(fallbackDeviceId);
  return {
    label: String(favorite?.name ?? "Favorite"),
    icon: favorite?.icon ? String(favorite.icon) : null,
    action: favorite?.action ?? null,
    commandId,
    deviceId
  };
}

// remote-card/src/sections/macro-favorites.ts
function deviceBand(name) {
  return name ? b2`<div class="drawer-btn__device" title=${name}>${name}</div>` : A;
}
function renderDrawerButton(params, item, type) {
  const model = drawerButtonModel(item, type, params.currentActivityId);
  const deviceName = type === "favorites" && params.favoriteDeviceName && Number.isFinite(model.deviceId) ? params.favoriteDeviceName(model.deviceId) : "";
  return b2`
    <ha-card
      class="drawer-btn${deviceName ? " drawer-btn--banded" : ""}"
      role="button"
      tabindex="0"
      ${primaryActionRef(() => {
    if (!Number.isFinite(model.commandId) || !Number.isFinite(model.deviceId)) return;
    params.onDrawerItem({ model, itemType: type, rawItem: item });
  })}
    >
      ${deviceBand(deviceName)}
      <div class="drawer-btn__inner drawer-btn__inner--stack">
        ${model.icon ? b2`<ha-icon class="drawer-btn__icon" icon=${model.icon}></ha-icon>` : A}
        <div class="name">${model.label}</div>
      </div>
    </ha-card>
  `;
}
function renderCustomFavoriteButton(params, favorite) {
  const model = customFavoriteButtonModel(favorite, params.currentActivityId);
  const deviceName = params.favoriteDeviceName && !model.action && favorite.device_id != null ? params.favoriteDeviceName(model.deviceId) : "";
  return b2`
    <ha-card
      class="drawer-btn drawer-btn--custom${deviceName ? " drawer-btn--banded" : ""}"
      role="button"
      tabindex="0"
      style="grid-column: 1 / -1;"
      ${primaryActionRef(() => params.onCustomFavorite({ model, rawFavorite: favorite }))}
    >
      ${deviceBand(deviceName)}
      <div class="drawer-btn__inner drawer-btn__inner--row">
        ${model.icon ? b2`<ha-icon class="drawer-btn__icon" icon=${model.icon}></ha-icon>` : A}
        <div class="name">${model.label}</div>
      </div>
    </ha-card>
  `;
}
function itemKey(item, type) {
  const commandId = item.command_id ?? item.id ?? "";
  const deviceId = item.device_id ?? item.device ?? "";
  const name = item.name ?? "";
  const action = item.action ? JSON.stringify(item.action) : "";
  return `${type}:${String(deviceId)}:${String(commandId)}:${String(name)}:${action}`;
}
function withUniqueKeys(entries) {
  const occurrences = /* @__PURE__ */ new Map();
  return entries.map((entry) => {
    const base = itemKey(entry.item, entry.kind);
    const occurrence = occurrences.get(base) ?? 0;
    occurrences.set(base, occurrence + 1);
    return { ...entry, key: `${base}#${occurrence}` };
  });
}
function renderDrawerItems(params, items, type) {
  const entries = withUniqueKeys(items.map((item) => ({ kind: type, item })));
  return b2`${c6(
    entries,
    (entry) => entry.key,
    (entry) => renderDrawerButton(params, entry.item, type)
  )}`;
}
function renderFavoritesItems(params) {
  const items = withUniqueKeys([
    ...params.customFavorites.map((item) => ({ kind: "custom", item })),
    ...params.favorites.map((item) => ({ kind: "favorite", item }))
  ]);
  return b2`${c6(
    items,
    (entry) => entry.key,
    (entry) => entry.kind === "custom" ? renderCustomFavoriteButton(params, entry.item) : renderDrawerButton(params, entry.item, "favorites")
  )}`;
}
function renderTab(_params, label, visible, active, disabled, onClick) {
  if (!visible) return A;
  const classes = [
    "macroFavoritesButton",
    ...active ? ["active-tab"] : [],
    ...disabled ? ["disabled"] : []
  ].join(" ");
  return b2`
    <sb-key-button
      class=${classes}
      .label=${label}
      .icon=${null}
      .trailingIcon=${drawerTabChevronIcon()}
      .accessibilityLabel=${label}
      .sizeVar=${"--sb-tab-font-size"}
      .disabled=${disabled}
      .onTrigger=${onClick}
    ></sb-key-button>
  `;
}
function drawerTabChevronIcon() {
  return remoteCardDirection() === "rtl" ? "mdi:chevron-left" : "mdi:chevron-right";
}
function rowRadiusStyle(anyOpen, up) {
  const r6 = "var(--sb-group-radius)";
  return [
    `border-top-left-radius: ${anyOpen && up ? "0" : r6}`,
    `border-top-right-radius: ${anyOpen && up ? "0" : r6}`,
    `border-bottom-left-radius: ${anyOpen && !up ? "0" : r6}`,
    `border-bottom-right-radius: ${anyOpen && !up ? "0" : r6}`,
    "transition: border-radius 0.2s ease"
  ].join("; ");
}
function renderMacroFavorites(params) {
  const isMacro = params.activeDrawer === "macros";
  const isFav = params.activeDrawer === "favorites";
  const anyOpen = isMacro || isFav;
  const setRef = (r6) => r6 ? n6(r6) : A;
  return b2`
    <div
      class="mf-container${params.drawerUp ? " drawer-up" : ""}"
      style=${params.visible ? "" : "display: none !important;"}
      ${setRef(params.containerRef)}
    >
      <div
        class="macroFavorites"
        style=${rowRadiusStyle(anyOpen, params.drawerUp)}
        ${setRef(params.rowRef)}
      >
        <div class="macroFavoritesGrid${params.single ? " single" : ""}">
          ${renderTab(
    params,
    str().card.macrosTab,
    params.showMacrosButton,
    isMacro,
    params.macrosDisabled,
    params.onToggleMacros
  )}
          ${renderTab(
    params,
    str().card.favoritesTab,
    params.showFavoritesButton,
    isFav,
    params.favoritesDisabled,
    params.onToggleFavorites
  )}
        </div>
      </div>
      <div
        class="mf-overlay mf-overlay--macros${isMacro ? " open" : ""}"
        ${setRef(params.macrosOverlayRef)}
      >
        <div class="mf-grid">
          ${params.renderMacrosContent ? renderDrawerItems(params, params.macros, "macros") : A}
        </div>
      </div>
      <div
        class="mf-overlay mf-overlay--favorites${isFav ? " open" : ""}"
        ${setRef(params.favoritesOverlayRef)}
      >
        <div class="mf-grid">
          ${params.renderFavoritesContent ? renderFavoritesItems(params) : A}
        </div>
      </div>
    </div>
  `;
}
function renderInlineDrawerRow(params) {
  const gridClass = params.kind === "commands" ? "inline-drawer-row__grid mf-grid mf-grid--commands" : "inline-drawer-row__grid mf-grid";
  const filterStrip = params.filter ? params.power ? b2`
          <div class="inline-filter-row">
            ${renderCommandsFilter(params.filter)}
            ${renderPowerKey(params.power)}
          </div>
        ` : renderCommandsFilter(params.filter) : A;
  return b2`
    <div
      class="inline-drawer-row inline-drawer-row--${params.kind}"
      style=${params.visible ? "" : "display: none !important;"}
    >
      ${filterStrip}
      <div
        class="inline-drawer-row__scroller"
        style="--inline-row-visible-rows: ${params.visibleRows};"
      >
        <div class=${gridClass}>
          ${params.itemCount ? params.items : b2`
                <div class="inline-drawer-row__empty" style="grid-column: 1 / -1;">
                  ${params.emptyText}
                </div>
              `}
        </div>
      </div>
    </div>
  `;
}
function renderPowerKey(params) {
  return b2`
    <sb-key-button
      class="sb-power-key${params.busy ? " sb-power-key--busy" : ""}"
      .label=${null}
      .icon=${"mdi:power"}
      .accessibilityLabel=${params.label}
      .disabled=${params.disabled || params.busy}
      .onTrigger=${() => params.onToggle()}
    ></sb-key-button>
  `;
}
function renderPowerRow(power) {
  return b2`
    <div class="commands-row commands-row--power commands-row--power-only">
      <div class="commands-row__spacer"></div>
      ${renderPowerKey(power)}
    </div>
  `;
}
function renderCommandsFilter(filter) {
  return b2`
    <input
      class="sb-commands-filter"
      type="text"
      .value=${filter.value}
      placeholder=${filter.placeholder}
      aria-label=${filter.placeholder}
      @input=${(ev) => {
    const target = ev.target;
    filter.onInput(String(target?.value ?? ""));
  }}
      @keydown=${(ev) => ev.stopPropagation()}
    />
  `;
}
function renderCommandButton(params, command) {
  return b2`
    <ha-card
      class="drawer-btn drawer-btn--command"
      role="button"
      tabindex="0"
      ${primaryActionRef(() => {
    if (!Number.isFinite(command.command_id)) return;
    params.onCommand(command);
  })}
    >
      <div class="drawer-btn__inner drawer-btn__inner--row">
        <div class="name">${command.name}</div>
      </div>
    </ha-card>
  `;
}
function renderCommandsItems(params) {
  return b2`${c6(
    params.commands,
    (command) => `${command.command_id}:${command.name}`,
    (command) => renderCommandButton(params, command)
  )}`;
}
function renderCommandsDrawer(params) {
  const setRef = (r6) => r6 ? n6(r6) : A;
  return b2`
    <div
      class="commands-row${params.power ? " commands-row--power" : ""}"
      style=${params.visible ? "" : "display: none !important;"}
    >
    <div
      class="mf-container${params.drawerUp ? " drawer-up" : ""}"
      ${setRef(params.containerRef)}
    >
      <div
        class="macroFavorites"
        style=${rowRadiusStyle(params.open, params.drawerUp)}
        ${setRef(params.rowRef)}
      >
        <div class="macroFavoritesGrid single">
          ${renderTab(
    null,
    params.tabLabel,
    true,
    params.open,
    params.disabled,
    params.onToggle
  )}
        </div>
      </div>
      <div
        class="mf-overlay mf-overlay--commands${params.open ? " open" : ""}"
        ${setRef(params.overlayRef)}
      >
        ${params.renderContent ? b2`
              ${renderCommandsFilter(params.filter)}
              <div class="mf-grid mf-grid--commands">
                ${params.commands.length ? renderCommandsItems(params) : b2`
                      <div class="inline-drawer-row__empty" style="grid-column: 1 / -1;">
                        ${params.emptyText}
                      </div>
                    `}
              </div>
            ` : A}
      </div>
    </div>
    ${params.power ? renderPowerKey(params.power) : A}
    </div>
  `;
}

// remote-card/src/sections/assist.ts
function renderAssistRow(params) {
  return b2`
    <div
      class="automationAssist"
      style=${params.visible ? "" : "display: none !important;"}
    >
      <div class="automationAssist__header">
        <div class="automationAssist__label">${str().assist.label}</div>
      </div>
      <div class="automationAssist__status">${params.controller.statusText()}</div>
    </div>
  `;
}
function renderAssistModal(params) {
  const controller = params.controller;
  const view = controller.modalViewState();
  const onBackdropClick = (ev) => {
    if (ev.target === ev.currentTarget) controller.closeMqttModal();
  };
  return b2`
    <div
      class="sb-modal${view.open ? " open" : ""}"
      role="dialog"
      aria-modal="true"
      @click=${onBackdropClick}
    >
      <div class="sb-modal__dialog">
        <div class="sb-modal__header">
          <div class="sb-modal__title">${str().assist.deviceDetectedTitle}</div>
          <button
            type="button"
            class="sb-modal__close"
            aria-label=${str().assist.close}
            @click=${() => controller.closeMqttModal()}
          >
            ✕
          </button>
        </div>
        <div class="sb-modal__body">
          <div class="sb-modal__text">${view.text}</div>
        </div>
        <div class="sb-modal__actions">
          <label
            class="sb-modal__optout"
            style=${view.showActivityRow ? "" : "display: none !important;"}
          >
            <input
              type="checkbox"
              .checked=${controller.modalActivityChecked}
              @change=${(ev) => controller.setModalActivityChecked(
    Boolean(ev.target.checked)
  )}
            />
            <span>${str().assist.alsoActivityTriggers}</span>
          </label>
          <a
            class="sb-modal__link"
            href="https://github.com/m3tac0de/sofabaton-virtual-remote/blob/main/docs/automation_triggers.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            ${str().assist.seeDocs}
          </a>
          <button
            type="button"
            class="automationAssist__startBtn automationAssist__mqttBtn${view.createDisabled ? " disabled" : ""}"
            .disabled=${view.createDisabled}
            style=${view.showCreate ? "" : "display: none !important;"}
            ${primaryActionRef(() => void controller.createTriggers())}
          >
            ${view.createLabel}
          </button>
          <label class="sb-modal__optout">
            <input
              type="checkbox"
              @change=${(ev) => {
    if (ev.target.checked) {
      controller.setModalOptOut(true);
    }
  }}
            />
            <span>${str().assist.dontShowAgain}</span>
          </label>
          <button
            type="button"
            class="automationAssist__startBtn"
            style=${view.showStart ? "" : "display: none !important;"}
            ${primaryActionRef(() => controller.setActive(true))}
          >
            ${str().assist.startCapturing}
          </button>
        </div>
      </div>
    </div>
  `;
}

// remote-card/src/remote-card-element.ts
function hexToRgbTriplet(value) {
  const hex = value.trim().slice(1);
  const full = hex.length === 3 ? hex.split("").map((c7) => c7 + c7).join("") : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [0, 2, 4].map((i7) => parseInt(full.slice(i7, i7 + 2), 16)).join(",");
}
var SofabatonRemoteCard = class extends i4 {
  constructor() {
    super();
    this._haElementsReady = false;
    this._editMode = false;
    // Imperative-edge state (mirrors the legacy fields)
    this._drawerUp = false;
    // Number pad face behind the D-pad (docs/internal/numpad-plan.md §2.4):
    // transient, never saved; reset on any page change or when the gate
    // stops passing.
    this._numpadOpen = false;
    this._numpadPageKey = null;
    this._drawerResetTimer = null;
    this._drawerContentResetTimer = null;
    this._closingDrawer = null;
    this._drawerMeasureSignature = null;
    this._drawerMeasurePending = false;
    this._appliedThemeVars = [];
    this._appliedThemeKey = null;
    this._lastGroupRadius = null;
    this._appliedSizingKey = null;
    this._lastLayeringKey = null;
    this._lastLayeringTargets = [null, null];
    this._layoutSignatureCache = null;
    this._layoutOverlayEl = null;
    this._lastLayoutSignature = null;
    this._keymapLoading = false;
    // Activity select dedupe (legacy handleActivitySelect closure state)
    this._lastSelectedActivityValue = null;
    this._lastSelectedActivityAt = 0;
    this._onOutsidePointerDown = null;
    this._onResize = null;
    this._onPreviewActivity = null;
    this._cardRef = e5();
    this._wrapRef = e5();
    this._layoutContainerRef = e5();
    this._activityRowRef = e5();
    this._loadIndicatorRef = e5();
    this._mfContainerRef = e5();
    this._dpadRef = e5();
    // The D-pad's touchpad face (sidebar/sidebar-touchpad.ts): the face this
    // browser chose (shared with the sidebar remote), whether the device takes
    // touch (the toggle is only offered then), and the gesture in progress.
    this._touchFace = readTouchpadFace();
    this._touchCapable = true;
    this._coarsePointer = null;
    this._padRef = e5();
    this._padPointer = null;
    /** The key gate the D-pad was last rendered with, for the gesture's sends. */
    this._padKeyGate = { disableAll: true, editMode: false };
    this._touchpad = new TouchpadGesture({
      canSend: (target) => this._padCanSend(target),
      hasOkLongPress: () => this._longPressForSpec(dpadKeySpec("ok")),
      onDirection: (direction, _at, index) => this._padStep(direction, index),
      onOk: (at) => this._padTap(at),
      onOkLongPress: () => this._onKeyPress(dpadKeySpec("ok"), new CustomEvent(LONG_PRESS_EVENT_TYPE)),
      onActiveDirection: (direction) => {
        const pad = this._padRef.value;
        if (!pad) return;
        if (direction) pad.dataset.dir = direction;
        else delete pad.dataset.dir;
      },
      haptic: () => this._fireEvent("haptic", "light"),
      repeats: (direction) => longPressEnabledForKey(this._store.config, direction)
    });
    this._macrosOverlayRef = e5();
    this._favoritesOverlayRef = e5();
    this._commandsOverlayRef = e5();
    this._macroFavoritesRowRef = e5();
    // ---------- the D-pad's touchpad face ----------
    this._onPointerChange = () => this._readTouchCapable();
    this._padDown = (ev) => {
      if (ev.isPrimary === false || typeof ev.button === "number" && ev.button !== 0) return;
      if (this._padPointer != null) return;
      if (!["up", "down", "left", "right", "ok"].some((target) => this._padCanSend(target))) return;
      const pad = ev.currentTarget;
      ev.preventDefault();
      try {
        pad.setPointerCapture?.(ev.pointerId);
      } catch {
      }
      this._padPointer = ev.pointerId;
      pad.classList.add("pressed");
      const rect = pad.getBoundingClientRect();
      this._touchpad.down({ x: ev.clientX, y: ev.clientY }, touchpadSwipeThreshold(Math.min(rect.width, rect.height)));
    };
    this._padMove = (ev) => {
      if (ev.pointerId === this._padPointer) this._touchpad.move({ x: ev.clientX, y: ev.clientY });
    };
    this._padUp = (ev) => {
      if (ev.pointerId !== this._padPointer) return;
      this._touchpad.up();
      this._padPointer = null;
      this._padRef.value?.classList.remove("pressed");
    };
    this._padCancel = (ev) => {
      if (ev.pointerId !== this._padPointer) return;
      this._touchpad.cancel();
      this._padPointer = null;
      this._padRef.value?.classList.remove("pressed");
    };
    /** Arrow keys and Enter / Space on the focused pad. */
    this._padKeydown = (ev) => {
      const target = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "ok", " ": "ok" }[ev.key];
      if (!target) return;
      ev.preventDefault();
      if (!this._padCanSend(target)) return;
      this._fireEvent("haptic", "light");
      if (target === "ok") {
        const r6 = ev.currentTarget.getBoundingClientRect();
        this._padTap({ x: r6.left + r6.width / 2, y: r6.top + r6.height / 2 });
      } else {
        this._padStep(target, 0);
      }
    };
    this._store = new RemoteCardStore(
      () => this.requestUpdate(),
      {
        fireEvent: (type, detail) => this._fireEvent(type, detail),
        onHubQueueDrained: () => {
          this._assist.syncMqtt();
          this.requestUpdate();
        },
        onCommandPulseChange: () => this._syncLoadIndicator()
      }
    );
    this._assist = new AutomationAssistController({
      getHass: () => this._store.hass,
      assistEnabled: () => this._store.automationAssistEnabled(),
      entityId: () => String(this._store.config?.entity ?? ""),
      isEditMode: () => this._editMode,
      isX2: () => this._store.isX2(),
      isHubIntegration: () => this._store.isHubIntegration(),
      hubMacAttribute: () => this._store.remoteState()?.attributes?.hub_mac,
      hubQueueIdle: () => this._store.hubQueueIdle(),
      requestHubBasicData: () => this._store.hubRequestBasicData(),
      activities: () => this._store.activities(),
      activityNameForId: (id) => this._store.activityNameForId(id),
      currentActivityId: () => this._store.currentActivityId(),
      currentActivityLabel: () => this._store.currentActivityLabel(),
      resolveCommandDeviceId: (commandId, deviceId) => this._store.resolveCommandDeviceId(commandId, deviceId),
      callService: (domain, service, data) => this._store.callService(domain, service, data),
      onChange: () => this.requestUpdate()
    });
    void ensureHaElements().then(() => {
      this._haElementsReady = true;
      this.requestUpdate();
    });
  }
  // ---------- HA card API ----------
  setConfig(config) {
    this._store.setConfig(config);
    this._assist.resetActivityBaseline();
    this._drawerUp = false;
    if (this._drawerResetTimer) clearTimeout(this._drawerResetTimer);
    if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
    this._closingDrawer = null;
    this._drawerMeasureSignature = null;
    this._drawerMeasurePending = false;
  }
  set hass(hass) {
    const language = hass?.locale?.language ?? hass?.language;
    this.setLanguage(language);
    this._store.setHass(hass);
  }
  /** Switch the card's language (HA: from hass.locale; the web remote: from the page). */
  setLanguage(language) {
    const languageChanged = setRemoteCardLanguage(language);
    this.lang = remoteCardLanguage();
    this.dir = remoteCardDirection();
    if (languageChanged) this.requestUpdate();
  }
  /**
   * Install any RemoteBackend (docs/internal/web-remote-plan.md): the web
   * remote's server adapter. HA dashboards never call this; they set hass.
   */
  setBackend(backend) {
    this._store.setBackend(backend);
  }
  get hass() {
    return this._store.hass;
  }
  set editMode(value) {
    this._editMode = !!value;
    this._store.setEditMode(this._editMode);
    if (this._editMode && this._assist.active) {
      this._assist.setActive(false);
    }
  }
  get editMode() {
    return this._editMode;
  }
  getCardSize() {
    return 12;
  }
  static getConfigElement() {
    return document.createElement(EDITOR);
  }
  static getStubConfig() {
    return { entity: "" };
  }
  // ---------- lifecycle ----------
  connectedCallback() {
    super.connectedCallback();
    this._store.connected();
    this._installOutsideCloseHandler();
    this._coarsePointer = typeof window.matchMedia === "function" ? window.matchMedia(COARSE_POINTER_QUERY) : null;
    this._coarsePointer?.addEventListener?.("change", this._onPointerChange);
    this._readTouchCapable();
    if (!this._onResize) {
      this._onResize = () => {
        if (!this._store.activeDrawer) return;
        this._updateDrawerDirection();
        this._syncLayering();
      };
    }
    window.addEventListener("resize", this._onResize, { passive: true });
    if (!this._onPreviewActivity) {
      this._onPreviewActivity = (event) => {
        const detail = event?.detail || {};
        const entity = this._store.config?.entity;
        if (detail.entity && entity && detail.entity !== entity) return;
        this._store.setPreviewActivity(detail.previewActivity ?? "");
        if (this._editMode) {
          this.requestUpdate();
        }
      };
    }
    window.addEventListener("sofabaton-preview-activity", this._onPreviewActivity);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this._removeOutsideCloseHandler();
    this._coarsePointer?.removeEventListener?.("change", this._onPointerChange);
    this._coarsePointer = null;
    this._touchpad.cancel();
    this._padPointer = null;
    if (this._onResize) {
      window.removeEventListener("resize", this._onResize);
      this._onResize = null;
    }
    if (this._onPreviewActivity) {
      window.removeEventListener("sofabaton-preview-activity", this._onPreviewActivity);
    }
    if (this._drawerResetTimer) clearTimeout(this._drawerResetTimer);
    if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
    this._store.disconnected();
    this._assist.disconnected();
  }
  _fireEvent(type, detail = {}) {
    this.dispatchEvent(
      new CustomEvent(type, { detail, bubbles: true, composed: true })
    );
  }
  // ---------- outside close (drawers + activity menu) ----------
  _installOutsideCloseHandler() {
    if (this._onOutsidePointerDown) return;
    this._onOutsidePointerDown = (e6) => {
      const path = typeof e6.composedPath === "function" ? e6.composedPath() : [];
      if (this._store.activeDrawer) {
        const clickedInOverlay = this._macrosOverlayRef.value && path.includes(this._macrosOverlayRef.value) || this._favoritesOverlayRef.value && path.includes(this._favoritesOverlayRef.value) || this._commandsOverlayRef.value && path.includes(this._commandsOverlayRef.value);
        const clickedInToggleRow = this._macroFavoritesRowRef.value && path.includes(this._macroFavoritesRowRef.value);
        if (!(clickedInOverlay || clickedInToggleRow)) {
          this._setActiveDrawer(null);
        }
      }
      if (this._numpadOpen) {
        const dpad = this._dpadRef.value;
        if (!(dpad && path.includes(dpad))) {
          this._numpadOpen = false;
          this.requestUpdate();
        }
      }
      if (this._store.activityMenuOpen) {
        const clickedInActivity = this._activityRowRef.value && path.includes(this._activityRowRef.value);
        if (!clickedInActivity) {
          this._store.activityMenuOpen = false;
          this._syncLayering();
        }
      }
    };
    document.addEventListener("pointerdown", this._onOutsidePointerDown, true);
  }
  _removeOutsideCloseHandler() {
    if (!this._onOutsidePointerDown) return;
    document.removeEventListener("pointerdown", this._onOutsidePointerDown, true);
    this._onOutsidePointerDown = null;
  }
  // ---------- drawers ----------
  _toggleDrawer(type) {
    this._setActiveDrawer(this._store.activeDrawer === type ? null : type);
  }
  _retainClosingDrawer(type) {
    this._closingDrawer = type;
    if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
    this._drawerContentResetTimer = setTimeout(() => {
      if (this._closingDrawer !== type) return;
      this._closingDrawer = null;
      this._drawerContentResetTimer = null;
      this.requestUpdate();
    }, DRAWER_DIRECTION_RESET_MS);
  }
  _setActiveDrawer(type) {
    const previous = this._store.activeDrawer;
    if (previous === type) return;
    if (previous) this._retainClosingDrawer(previous);
    if (type && this._closingDrawer === type) {
      this._closingDrawer = null;
      if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
      this._drawerContentResetTimer = null;
    }
    this._store.activeDrawer = type;
    this._drawerMeasurePending = Boolean(type);
    if (!type) this._scheduleDrawerDirectionReset();
    this._syncLayering();
    this.requestUpdate();
  }
  _updateDrawerDirection() {
    if (!this._store.activeDrawer) return;
    const row = this._macroFavoritesRowRef.value;
    const isCommands = this._store.activeDrawer === "commands";
    const overlay = isCommands ? this._commandsOverlayRef.value : this._store.activeDrawer === "favorites" ? this._favoritesOverlayRef.value : this._macrosOverlayRef.value;
    if (!row || !overlay) return;
    const rowRect = row.getBoundingClientRect();
    const cardRect = this._cardRef.value && typeof this._cardRef.value.getBoundingClientRect === "function" ? this._cardRef.value.getBoundingClientRect() : null;
    const nextUp = drawerDirection({
      // The commands drawer ignores the 350px cap and takes what the
      // viewport gives it (device-mode-plan.md §4.2).
      desired: drawerDesiredHeight(
        overlay.scrollHeight || 0,
        isCommands ? window.innerHeight : void 0
      ),
      rowTop: rowRect.top,
      rowBottom: rowRect.bottom,
      cardTop: cardRect?.top ?? null,
      cardBottom: cardRect?.bottom ?? null,
      viewportHeight: window.innerHeight
    }) === "up";
    if (isCommands) {
      overlay.style.maxHeight = `${commandsOverlayMaxHeight({
        up: nextUp,
        rowTop: rowRect.top,
        rowBottom: rowRect.bottom,
        cardTop: cardRect?.top ?? null,
        cardBottom: cardRect?.bottom ?? null,
        viewportHeight: window.innerHeight
      })}px`;
    }
    if (nextUp !== this._drawerUp) {
      this._drawerUp = nextUp;
      this.requestUpdate();
    }
  }
  _scheduleDrawerDirectionReset() {
    if (this._drawerResetTimer) clearTimeout(this._drawerResetTimer);
    this._drawerResetTimer = setTimeout(() => {
      if (this._store.activeDrawer) return;
      if (this._drawerUp) {
        this._drawerUp = false;
        this.requestUpdate();
      }
    }, DRAWER_DIRECTION_RESET_MS);
  }
  _syncLayering() {
    const activityRow = this._activityRowRef.value;
    let mfContainer = this._mfContainerRef.value;
    if (!activityRow || !mfContainer) return;
    mfContainer = mfContainer.closest(".commands-row") ?? mfContainer;
    const key = `${this._store.activityMenuOpen ? 1 : 0}:${this._store.activeDrawer || ""}`;
    const targets = [activityRow, mfContainer];
    if (this._lastLayeringKey === key && this._lastLayeringTargets[0] === targets[0] && this._lastLayeringTargets[1] === targets[1]) {
      return;
    }
    const z2 = layeringZIndexes(
      Boolean(this._store.activityMenuOpen),
      Boolean(this._store.activeDrawer)
    );
    activityRow.style.zIndex = z2.activity;
    mfContainer.style.zIndex = z2.drawer;
    this._lastLayeringKey = key;
    this._lastLayeringTargets = targets;
  }
  // ---------- activity select ----------
  _handleActivitySelect(ev) {
    if (this._editMode) return;
    const select = ev.target;
    const value = ev?.detail?.value ?? select?.value;
    if (value == null) return;
    const now = Date.now();
    if (String(value) === this._lastSelectedActivityValue && now - this._lastSelectedActivityAt < 250) {
      return;
    }
    this._lastSelectedActivityValue = String(value);
    this._lastSelectedActivityAt = now;
    this._fireEvent("haptic", "light");
    this._control(this._store.setActivity(value));
  }
  /** Run a control request: a refusal ends any activity wait instead of
   *  escaping as an unhandled rejection (CR-F4a-7). */
  /** `onFail` adds a send's own failure mark (a touchpad step's red wave). */
  _control(request, onFail) {
    request.catch(() => {
      this._store.controlFailed();
      onFail?.();
    });
  }
  _readTouchCapable() {
    const capable = deviceHasTouch({
      maxTouchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints : void 0,
      anyCoarsePointer: this._coarsePointer?.matches
    });
    if (capable === this._touchCapable) return;
    this._touchCapable = capable;
    this.requestUpdate();
  }
  _toggleTouchFace() {
    this._touchFace = !this._touchFace;
    writeTouchpadFace(this._touchFace);
    this._touchpad.cancel();
    this._numpadOpen = false;
    this._fireEvent("haptic", "light");
    this.requestUpdate();
  }
  /** The same gate as the D-pad's keys (renderKey). */
  _padCanSend(target) {
    const { disableAll, editMode } = this._padKeyGate;
    return !disableAll && (editMode || this._store.isEnabled(dpadKeySpec(target).id));
  }
  /** A swipe step (index 0) or one of its repeats, sent as the arrow key would be. A
   *  repeat goes out as index + 1: Key capture records index 0 and 1, and the swipe
   *  itself is the press, so its first repeat must not record a second one. */
  _padStep(direction, index) {
    const ev = index > 0 ? new CustomEvent(HOLD_REPEAT_EVENT_TYPE, { detail: index + 1 }) : void 0;
    this._padWave(direction);
    this._onKeyPress(dpadKeySpec(direction), ev, () => this._padWave(direction, true));
  }
  _padTap(at) {
    this._padRing(at);
    this._onKeyPress(dpadKeySpec("ok"));
  }
  /** A step's mark: an arc that leaves the pad's centre towards the swipe's edge. */
  _padWave(direction, failed = false) {
    const pad = this._padRef.value;
    if (!pad) return;
    const w2 = pad.clientWidth;
    const h6 = pad.clientHeight;
    const d3 = Math.min(w2, h6) * 0.5;
    const along = direction === "left" || direction === "right" ? w2 : h6;
    const wave = document.createElement("div");
    wave.className = failed ? "tp-wave err" : "tp-wave";
    wave.dataset.dir = direction;
    wave.style.cssText = `left:${w2 / 2 - d3 / 2}px;top:${h6 / 2 - d3 / 2}px;width:${d3}px;height:${d3}px;--sb-wave-travel:${Math.max(0, along / 2 - d3 / 2 - Math.min(w2, h6) * 0.05)}px`;
    pad.appendChild(wave);
    wave.addEventListener("animationend", () => wave.remove());
    setTimeout(() => wave.remove(), 1500);
  }
  /** A tap's mark: a ring from the fingertip, as a press. */
  _padRing(at) {
    const pad = this._padRef.value;
    if (!pad) return;
    const r6 = pad.getBoundingClientRect();
    const ring = document.createElement("div");
    ring.className = "tp-ring";
    ring.style.cssText = `left:${at.x - r6.left - 30}px;top:${at.y - r6.top - 30}px`;
    pad.appendChild(ring);
    ring.addEventListener("animationend", () => ring.remove());
    setTimeout(() => ring.remove(), 1500);
  }
  /**
   * Single stable entry point for the activity/device dropdown. The select's
   * listeners are wired ONCE per node (listenersRef), so the closure they
   * capture must not bake in the render-time mode — this delegate reads the
   * mode at event time instead.
   */
  _handleSelect(ev) {
    const deviceMode = this._store.mode() === "device" && this._store.deviceModeAvailable();
    if (deviceMode) {
      this._handleDeviceSelect(ev);
    } else {
      this._handleActivitySelect(ev);
    }
  }
  _handleDeviceSelect(ev) {
    if (this._editMode) return;
    const select = ev.target;
    const value = ev?.detail?.value ?? select?.value;
    if (value == null) return;
    const now = Date.now();
    if (String(value) === this._lastSelectedActivityValue && now - this._lastSelectedActivityAt < 250) {
      return;
    }
    this._lastSelectedActivityValue = String(value);
    this._lastSelectedActivityAt = now;
    this._fireEvent("haptic", "light");
    const deviceId = String(value) === "" ? null : Number(value);
    this._store.setDevice(Number.isFinite(deviceId) ? deviceId : null);
  }
  _openNumpad() {
    if (this._numpadOpen) return;
    this._numpadOpen = true;
    this._fireEvent("haptic", "light");
    this.requestUpdate();
    void this.updateComplete.then(() => this._focusDpadControl(".dpad-face--numpad .key"));
  }
  _closeNumpad(restoreFocus) {
    if (!this._numpadOpen) return;
    this._numpadOpen = false;
    this.requestUpdate();
    if (restoreFocus) void this.updateComplete.then(() => this._focusDpadControl(".dpad-numpad-toggle"));
  }
  // Select by class, never by an internal tag name: the embed renames the
  // card's elements, and a tag inside a selector string is not rewritten.
  _focusDpadControl(selector) {
    const target = this._dpadRef.value?.querySelector(selector);
    const control = target?.shadowRoot?.querySelector(".sb-key-control") ?? target;
    control?.focus();
  }
  _handleModeToggle() {
    if (this._editMode) return;
    this._fireEvent("haptic", "light");
    this._setActiveDrawer(null);
    this._numpadOpen = false;
    this._store.toggleMode();
  }
  _syncLoadIndicator() {
    this._loadIndicatorRef.value?.classList.toggle(
      "is-loading",
      this._store.isLoadingActive() || this._keymapLoading
    );
  }
  // ---------- theming (imperative, on the ha-card like the legacy) ----------
  _applyLocalTheme(themeName) {
    const root = this._cardRef.value;
    const hass = this._store.hass;
    if (!root) return false;
    const bgOverrideCss = rgbToCss(this._store.config?.background_override);
    const themeDef = themeName ? hass?.themes?.themes?.[themeName] : null;
    const themeMode = hass?.themes?.darkMode ? "dark" : "light";
    const appliedKey = `${themeName || ""}||${bgOverrideCss}||${themeMode}||${JSON.stringify(themeDef ?? null)}`;
    if (this._appliedThemeKey === appliedKey) return false;
    for (const cssVar of this._appliedThemeVars) {
      root.style.removeProperty(cssVar);
    }
    this._appliedThemeVars = [];
    this._appliedThemeKey = appliedKey;
    this._lastGroupRadius = null;
    let vars = null;
    if (themeName) {
      const def = themeDef;
      if (def && typeof def === "object") {
        vars = def;
        const defWithModes = def;
        if (defWithModes.modes && typeof defWithModes.modes === "object") {
          const mode = hass?.themes?.darkMode ? "dark" : "light";
          vars = { ...def, ...defWithModes.modes?.[mode] || {} };
          delete vars.modes;
        }
        for (const [k2, v3] of Object.entries(vars)) {
          if (v3 == null || typeof v3 !== "string" && typeof v3 !== "number") continue;
          const cssVar = k2.startsWith("--") ? k2 : `--${k2}`;
          root.style.setProperty(cssVar, String(v3));
          this._appliedThemeVars.push(cssVar);
        }
        for (const [k2, v3] of Object.entries(vars)) {
          if (typeof v3 !== "string" || !v3.startsWith("#")) continue;
          const key = k2.startsWith("--") ? k2.slice(2) : k2;
          if (vars[`rgb-${key}`] !== void 0 || vars[`--rgb-${key}`] !== void 0) continue;
          const triplet = hexToRgbTriplet(v3);
          if (!triplet) continue;
          const cssVar = `--rgb-${key}`;
          root.style.setProperty(cssVar, triplet);
          this._appliedThemeVars.push(cssVar);
        }
      }
    }
    const themeBg = vars?.["ha-card-background"] ?? vars?.["card-background-color"] ?? vars?.["ha-card-background-color"] ?? vars?.["primary-background-color"] ?? null;
    const finalBg = bgOverrideCss || themeBg;
    const override = this._store.config?.background_override;
    if (bgOverrideCss && Array.isArray(override) && override.length === 3) {
      const [r6, g2, b3] = override.map((v3) => Number(v3) / 255);
      const lin = (c7) => c7 <= 0.03928 ? c7 / 12.92 : ((c7 + 0.055) / 1.055) ** 2.4;
      const luminance = 0.2126 * lin(r6) + 0.7152 * lin(g2) + 0.0722 * lin(b3);
      root.style.setProperty("--sb-overlay-base", luminance < 0.4 ? "#ffffff" : "#000000");
      this._appliedThemeVars.push("--sb-overlay-base");
    }
    if (finalBg) {
      root.style.setProperty("--ha-card-background", String(finalBg));
      root.style.setProperty("--card-background-color", String(finalBg));
      root.style.setProperty("--ha-card-background-color", String(finalBg));
      root.style.setProperty("background", String(finalBg));
      root.style.setProperty("background-color", String(finalBg));
      this._appliedThemeVars.push(
        "--ha-card-background",
        "--card-background-color",
        "--ha-card-background-color",
        "background",
        "background-color"
      );
    } else {
      root.style.removeProperty("background");
      root.style.removeProperty("background-color");
    }
    return true;
  }
  _updateGroupRadius() {
    const root = this._cardRef.value;
    if (!root) return;
    const cs = getComputedStyle(root);
    const candidates = [
      "--ha-card-border-radius",
      "--ha-control-border-radius",
      "--mdc-shape-medium",
      "--mdc-shape-small",
      "--mdc-shape-large"
    ];
    let radius = "";
    for (const name of candidates) {
      const v3 = (cs.getPropertyValue(name) || "").trim();
      if (v3) {
        radius = v3;
        break;
      }
    }
    if (!radius) radius = "18px";
    if (this._lastGroupRadius === radius) return;
    this._lastGroupRadius = radius;
    root.style.setProperty("--sb-group-radius", radius);
    if (!this._appliedThemeVars.includes("--sb-group-radius")) {
      this._appliedThemeVars.push("--sb-group-radius");
    }
  }
  _applyHostSizing() {
    const mw = this._store.config?.max_width;
    const shrink = this._store.config?.shrink;
    const sizingKey = `${typeof mw}:${String(mw ?? "")}||${typeof shrink}:${String(shrink ?? "")}`;
    if (this._appliedSizingKey === sizingKey) return;
    this._appliedSizingKey = sizingKey;
    if (mw == null || mw === "" || mw === 0) {
      this.style.removeProperty("--remote-max-width");
    } else if (typeof mw === "number" && Number.isFinite(mw) && mw > 0) {
      this.style.setProperty("--remote-max-width", `${mw}px`);
    } else if (typeof mw === "string" && mw.trim()) {
      this.style.setProperty("--remote-max-width", mw.trim());
    }
    const shrinkNum = typeof shrink === "number" ? shrink : typeof shrink === "string" ? Number(shrink) : 0;
    if (!Number.isFinite(shrinkNum) || shrinkNum <= 0) {
      this.style.removeProperty("--remote-zoom");
    } else {
      const z2 = Math.max(0.1, Math.min(1, 1 - shrinkNum / 100));
      this.style.setProperty("--remote-zoom", String(z2));
    }
  }
  // ---------- layout-change crossfade ----------
  _prefersReducedMotion() {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  _clearLayoutOverlay() {
    if (this._layoutOverlayEl) {
      this._layoutOverlayEl.remove();
      this._layoutOverlayEl = null;
    }
  }
  _maybeAnimateLayoutChange(nextSignature) {
    const layoutContainer = this._layoutContainerRef.value;
    const wrap = this._wrapRef.value;
    if (!layoutContainer || !wrap) return;
    if (this._layoutSignatureCache == null) {
      this._layoutSignatureCache = nextSignature;
      return;
    }
    if (this._layoutSignatureCache === nextSignature) return;
    this._layoutSignatureCache = nextSignature;
    if (this._store.backend?.kind === "server" || this._prefersReducedMotion()) {
      this._clearLayoutOverlay();
      return;
    }
    const wrapRect = wrap.getBoundingClientRect();
    const layoutRect = layoutContainer.getBoundingClientRect();
    if (!wrapRect.width || !layoutRect.width) return;
    this._clearLayoutOverlay();
    const overlay = document.createElement("div");
    overlay.className = "layout-overlay";
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.top = `${layoutRect.top - wrapRect.top}px`;
    overlay.style.left = `${layoutRect.left - wrapRect.left}px`;
    overlay.style.width = `${layoutRect.width}px`;
    overlay.style.height = `${layoutRect.height}px`;
    overlay.appendChild(layoutContainer.cloneNode(true));
    wrap.appendChild(overlay);
    this._layoutOverlayEl = overlay;
    const cleanup = () => {
      if (this._layoutOverlayEl === overlay) {
        overlay.remove();
        this._layoutOverlayEl = null;
      }
    };
    overlay.addEventListener(
      "transitionend",
      (ev) => {
        if (ev.target === overlay) cleanup();
      },
      { once: true }
    );
    requestAnimationFrame(() => {
      overlay.classList.add("layout-overlay--fade");
    });
    setTimeout(cleanup, 320);
  }
  // ---------- render ----------
  render() {
    if (!this._haElementsReady || !this._store.config || !this._store.backend) {
      return A;
    }
    const store = this._store;
    const derived = store.deriveRuntimeState();
    const layoutConfig = derived.layoutConfig;
    this._lastLayoutSignature = derived.layoutSignature;
    const deviceMode = derived.mode === "device";
    this._keymapLoading = Boolean(derived.keymapLoading);
    this._assist.observeActivityState({
      currentLabel: deviceMode ? this._store.currentActivityLabel() : derived.currentLabel,
      activityId: derived.activityId != null ? Number(derived.activityId) : null,
      unavailable: derived.isUnavailable
    });
    if (!store.automationAssistEnabled() && this._assist.active) {
      this._assist.setActive(false);
    }
    this._assist.syncMqtt();
    const asRows = mfAsRows(layoutConfig);
    const macrosVisible = !deviceMode && macrosButtonEnabled(layoutConfig);
    const favoritesVisible = !deviceMode && favoritesButtonEnabled(layoutConfig);
    const macrosRowOn = asRows && macrosVisible;
    const favoritesRowOn = asRows && favoritesVisible;
    const showMacrosBtn = !asRows && macrosVisible;
    const showFavoritesBtn = !asRows && favoritesVisible;
    const commandsVisible = deviceMode && derived.showCommandsButton;
    const showCommandsDrawer = commandsVisible && !asRows;
    const commandsAsRow = commandsVisible && asRows;
    const disableAll = deviceMode ? derived.isUnavailable || !this._editMode && derived.deviceId == null : derived.isUnavailable || store.activityLoadingActive() || derived.loadPending || !this._editMode && derived.isPoweredOff;
    if (deviceMode && (store.activeDrawer === "macros" || store.activeDrawer === "favorites") || !deviceMode && store.activeDrawer === "commands") {
      this._retainClosingDrawer(store.activeDrawer);
      this._scheduleDrawerDirectionReset();
      store.activeDrawer = null;
    }
    let drawerDisplayState = null;
    if (!deviceMode) {
      drawerDisplayState = drawerVisibilityState({
        activeDrawer: store.activeDrawer,
        showMacrosButton: showMacrosBtn,
        showFavoritesButton: showFavoritesBtn,
        editMode: this._editMode,
        macros: derived.macros,
        favorites: derived.favorites,
        customFavorites: derived.customFavorites,
        disableAllButtons: disableAll
      });
      if (drawerDisplayState.closedByVisibility) {
        if (store.activeDrawer) this._retainClosingDrawer(store.activeDrawer);
        this._scheduleDrawerDirectionReset();
      }
      store.activeDrawer = drawerDisplayState.nextActiveDrawer;
    } else if (store.activeDrawer === "commands" && !showCommandsDrawer) {
      this._retainClosingDrawer("commands");
      this._scheduleDrawerDirectionReset();
      store.activeDrawer = null;
    }
    const activeDrawerCount = store.activeDrawer === "macros" ? derived.macros.length : store.activeDrawer === "favorites" ? derived.favorites.length + derived.customFavorites.length : store.activeDrawer === "commands" ? derived.commands.length : 0;
    const drawerMeasureSignature = `${store.activeDrawer || ""}:${activeDrawerCount}:${derived.commandFilter}:${derived.layoutSignature}`;
    if (this._drawerMeasureSignature !== drawerMeasureSignature) {
      this._drawerMeasureSignature = drawerMeasureSignature;
      this._drawerMeasurePending = Boolean(store.activeDrawer);
    }
    const numpadAvailable = derived.isX2 && numpadEnabled(layoutConfig) && (this._editMode || store.anyKeyBound(NUMPAD_KEY_IDS));
    const numpadPageKey = `${derived.mode}:${deviceMode ? derived.deviceId ?? "" : derived.activityId ?? ""}`;
    if (!numpadAvailable || numpadPageKey !== this._numpadPageKey) {
      this._numpadOpen = false;
    }
    this._numpadPageKey = numpadPageKey;
    const dpadOn = Boolean(layoutConfig.show_dpad);
    const touchpadOn = touchpadEnabled(layoutConfig);
    const touchOffered = touchpadOn && (!dpadOn || this._editMode || this._touchCapable);
    const touchToggle = dpadOn && touchOffered;
    const touchShowing = touchOffered && (!dpadOn || this._touchFace);
    if (!touchShowing && this._padPointer != null) {
      this._touchpad.cancel();
      this._padPointer = null;
    }
    this._padKeyGate = { disableAll, editMode: this._editMode };
    const keyParams = {
      isX2: derived.isX2,
      buttonVisibility: runtimeButtonVisibility({
        isX2: derived.isX2,
        showVolume: derived.showVolume,
        showChannel: derived.showChannel,
        showMedia: derived.showMedia,
        showDvr: derived.showDvr
      }),
      disableAll,
      editMode: this._editMode,
      isEnabled: (id) => store.isEnabled(id),
      onKeyPress: (spec, ev) => this._onKeyPress(spec, ev),
      holdRepeatForKey: (key) => longPressEnabledForKey(store.config, key),
      longPressForKey: (spec) => this._longPressForSpec(spec),
      showVolume: derived.showVolume,
      showChannel: derived.showChannel,
      showMedia: derived.showMedia,
      showDvr: derived.showDvr
    };
    const commandsFilter = {
      value: derived.commandFilter,
      placeholder: str().card.filterCommands,
      onInput: (value) => store.setCommandFilter(value)
    };
    const mfParams = {
      visible: Boolean(drawerDisplayState?.showMF),
      showMacrosButton: showMacrosBtn,
      showFavoritesButton: showFavoritesBtn,
      single: drawerDisplayState?.visibleCount === 1,
      macrosDisabled: Boolean(drawerDisplayState?.macrosDisabled),
      favoritesDisabled: Boolean(drawerDisplayState?.favoritesDisabled),
      activeDrawer: store.activeDrawer === "commands" ? null : store.activeDrawer,
      drawerUp: this._drawerUp,
      macros: derived.macros,
      favorites: derived.favorites,
      customFavorites: derived.customFavorites,
      currentActivityId: store.currentActivityId(),
      favoriteDeviceName: favoriteDeviceNamesEnabled(layoutConfig) ? (deviceId) => store.deviceNameForId(deviceId) ?? "" : null,
      renderMacrosContent: store.activeDrawer === "macros" || this._closingDrawer === "macros",
      renderFavoritesContent: store.activeDrawer === "favorites" || this._closingDrawer === "favorites",
      containerRef: this._mfContainerRef,
      rowRef: this._macroFavoritesRowRef,
      macrosOverlayRef: this._macrosOverlayRef,
      favoritesOverlayRef: this._favoritesOverlayRef,
      onToggleMacros: () => this._toggleDrawer("macros"),
      onToggleFavorites: () => this._toggleDrawer("favorites"),
      onDrawerItem: ({ model, itemType, rawItem }) => {
        this._assist.recordClick({
          label: model.label,
          commandId: model.commandId,
          deviceId: model.deviceId,
          commandType: model.commandType,
          icon: model.icon
        });
        store.triggerCommandPulse();
        this._control(store.sendDrawerItem(itemType, model.commandId, model.deviceId, rawItem));
      },
      onCustomFavorite: ({ model, rawFavorite }) => {
        if (this._assist.active) {
          this._assist.setStatus(str().assist.notCaptured);
        }
        if (model.action) {
          void store.runLovelaceAction(model.action, rawFavorite);
          return;
        }
        if (!Number.isFinite(model.commandId) || !Number.isFinite(model.deviceId)) {
          return;
        }
        store.triggerCommandPulse();
        this._control(store.sendCustomFavoriteCommand(model.commandId, model.deviceId));
      }
    };
    const powerVisible = deviceMode && powerButtonEnabled(layoutConfig) && (this._editMode || store.devicePowerConfigured());
    const powerParams = {
      busy: store.powerBusy,
      disabled: disableAll,
      label: str().card.powerButton,
      onToggle: () => {
        this._control(store.toggleDevicePower());
      }
    };
    const shortcutConfigs = deviceMode ? deviceShortcutsFromConfig(store.config, derived.deviceId) : {};
    const shortcutSlots = SHORTCUT_SLOTS.map((slot) => {
      const config = shortcutConfigs[slot];
      if (!config) {
        return { slot, icon: null, label: "", commandId: null, missing: false };
      }
      const keymapCommands = derived.keymapEntry?.status === "ready" ? derived.keymapEntry.commands : null;
      const match = keymapCommands?.find(
        (command) => command.command_id === config.command_id
      );
      return {
        slot,
        icon: config.icon,
        label: match?.name ?? str().assist.commandFallback(config.command_id),
        commandId: config.command_id,
        missing: keymapCommands != null && !match
      };
    });
    const shortcutsConfigured = shortcutSlots.some((slot) => slot.icon != null);
    const shortcutsVisible = deviceMode && shortcutsRowEnabled(layoutConfig) && (shortcutsConfigured || this._editMode);
    const commandsParams = {
      visible: showCommandsDrawer,
      open: store.activeDrawer === "commands",
      disabled: disableAll,
      drawerUp: this._drawerUp,
      commands: derived.commands,
      renderContent: store.activeDrawer === "commands" || this._closingDrawer === "commands",
      emptyText: str().card.noCommands,
      tabLabel: str().card.commandsTab,
      filter: commandsFilter,
      onToggle: () => this._toggleDrawer("commands"),
      onCommand: (command) => this._onCommandItem(command),
      containerRef: this._mfContainerRef,
      rowRef: this._macroFavoritesRowRef,
      overlayRef: this._commandsOverlayRef
    };
    const sharedRows = mfRowVisibleRows(layoutConfig);
    const midEnabled = derived.showVolume || derived.showChannel;
    const mediaEnabled = derived.isX2 ? derived.showMedia || derived.showDvr : derived.showMedia;
    const order = normalizedGroupOrder(layoutConfig.group_order);
    const keyStyle = keyStyleFromConfig(store.config);
    const tintedPanels = tintedPanelsFromConfig(store.config);
    const wrapClass = [
      "wrap",
      ...keyStyle === "flat" ? [] : [`wrap--keys-${keyStyle}`],
      ...tintedPanels ? ["wrap--panels"] : []
    ].join(" ");
    const groupTemplates = {
      activity: () => Boolean(layoutConfig.show_activity) ? renderActivityRow({
        hass: store.hass,
        visible: true,
        unavailable: derived.isUnavailable,
        options: deviceMode ? derived.deviceSelectState?.options ?? [] : derived.selectState?.options ?? [],
        selectLabel: deviceMode ? str().card.deviceSelectLabel : str().card.activitySelectLabel,
        resolvedValue: deviceMode ? derived.deviceSelectState?.resolvedValue ?? "" : derived.selectState?.resolvedValue ?? "",
        disabled: deviceMode ? Boolean(derived.deviceSelectState?.disabled) : Boolean(derived.selectState?.disabled),
        loading: store.isLoadingActive() || Boolean(derived.keymapLoading),
        modeToggle: derived.deviceModeAvailable ? {
          // Same icon pair as the control panel's Hub-tab subtabs.
          icon: deviceMode ? "mdi:audio-video" : "mdi:play-circle-outline",
          ariaLabel: deviceMode ? str().card.switchToActivityMode : str().card.switchToDeviceMode,
          // Inert in edit mode (the editor's layout selection drives
          // the previewed mode); rendered so the editor's Device mode
          // switch is visualized in the preview.
          onToggle: () => this._handleModeToggle()
        } : null,
        menuOpen: Boolean(store.activityMenuOpen),
        onSelect: (ev) => this._handleSelect(ev),
        onMenuOpened: () => {
          store.activityMenuOpen = true;
          this._syncLayering();
          this.requestUpdate();
        },
        onMenuClosed: () => {
          store.activityMenuOpen = false;
          this._syncLayering();
          this.requestUpdate();
        },
        rowRef: this._activityRowRef,
        loadIndicatorRef: this._loadIndicatorRef
      }) : A,
      macro_favorites: () => deviceMode ? showCommandsDrawer ? renderCommandsDrawer({
        ...commandsParams,
        power: powerVisible ? powerParams : null
      }) : powerVisible && !commandsAsRow ? renderPowerRow(powerParams) : A : drawerDisplayState?.showMF ? renderMacroFavorites(mfParams) : A,
      macros_row: () => deviceMode ? commandsAsRow ? renderInlineDrawerRow({
        kind: "commands",
        visible: true,
        visibleRows: sharedRows,
        items: renderCommandsItems({
          commands: derived.commands,
          onCommand: (command) => this._onCommandItem(command)
        }),
        itemCount: derived.commands.length,
        emptyText: str().card.noCommands,
        filter: commandsFilter,
        power: powerVisible ? powerParams : null
      }) : A : macrosRowOn ? renderInlineDrawerRow({
        kind: "macros",
        visible: true,
        visibleRows: sharedRows,
        items: renderDrawerItems(mfParams, derived.macros, "macros"),
        itemCount: derived.macros.length,
        emptyText: str().card.noMacros
      }) : A,
      favorites_row: () => !deviceMode && favoritesRowOn ? renderInlineDrawerRow({
        kind: "favorites",
        visible: true,
        visibleRows: sharedRows,
        items: renderFavoritesItems(mfParams),
        itemCount: derived.customFavorites.length + derived.favorites.length,
        emptyText: str().card.noFavorites
      }) : A,
      dpad: () => renderDpad(keyParams, Boolean(layoutConfig.show_dpad), {
        available: numpadAvailable,
        open: this._numpadOpen,
        hostRef: this._dpadRef,
        onOpen: () => this._openNumpad(),
        onClose: (restoreFocus) => this._closeNumpad(restoreFocus)
      }, touchOffered ? {
        showing: touchShowing,
        toggle: touchToggle,
        keyboardHint: !dpadOn && !this._touchCapable,
        onToggle: () => this._toggleTouchFace(),
        padRef: this._padRef,
        onPointerDown: this._padDown,
        onPointerMove: this._padMove,
        onPointerUp: this._padUp,
        onPointerCancel: this._padCancel,
        onKeydown: this._padKeydown
      } : null),
      nav: () => renderNavRow(keyParams, Boolean(layoutConfig.show_nav)),
      mid: () => renderMid(keyParams, midEnabled),
      media: () => renderMedia(keyParams, mediaEnabled),
      colors: () => renderColors(keyParams, Boolean(layoutConfig.show_colors)),
      abc: () => renderAbc(keyParams, Boolean(layoutConfig.show_abc) && derived.isX2),
      shortcuts: () => renderShortcutsRow(
        {
          editMode: this._editMode,
          disableAll,
          slots: shortcutSlots,
          onPress: (slot) => this._onShortcutPress(slot)
        },
        shortcutsVisible
      )
    };
    const noticeText = derived.isUnavailable ? str().card.remoteUnavailable : derived.noActivitiesMessage;
    const noticeTone = deviceMode && !derived.isUnavailable && derived.keymapEntry?.status === "error" ? "error" : "warning";
    const assistEnabled = store.automationAssistEnabled();
    return b2`
      <ha-card ${n6(this._cardRef)}>
        ${assistEnabled ? renderAssistModal({ visible: true, controller: this._assist }) : A}
        <div class=${wrapClass} ${n6(this._wrapRef)}>
          ${assistEnabled ? renderAssistRow({ visible: true, controller: this._assist }) : A}
          <div class="layout-container" ${n6(this._layoutContainerRef)}>
            ${noticeText ? b2`<div
                  class="sb-notice sb-notice--${noticeTone}"
                  role="status"
                  aria-live="polite"
                >
                  <ha-icon
                    icon=${noticeTone === "error" ? "mdi:alert-circle-outline" : "mdi:alert-outline"}
                  ></ha-icon>
                  <span class="sb-notice__text">${noticeText}</span>
                </div>` : A}
            ${c6(
      order.filter((key) => key in groupTemplates),
      (key) => key,
      (key) => groupTemplates[key]()
    )}
          </div>
        </div>
      </ha-card>
    `;
  }
  /**
   * Transparent hub long-press: arm the hold gesture on a hard button only
   * when its keymap row carries a binding on the current scope (activity
   * or device page) AND hold-to-repeat is not claiming the button (the
   * explicit hold_repeat opt-in wins that collision; a hold can only mean
   * one thing). Never armed in edit mode: sends are blocked there anyway.
   */
  _longPressForSpec(spec) {
    if (this._editMode) return false;
    const store = this._store;
    if (longPressEnabledForKey(store.config, spec.key)) return false;
    const scope = store.mode() === "device" ? store.currentDeviceId() : store.commandTarget(spec.id)?.activity_id ?? store.currentActivityId();
    return store.longPressAvailableForButton(spec.id, scope);
  }
  _onKeyPress(spec, ev, onFail) {
    const deviceMode = this._store.mode() === "device";
    const targetDeviceId = deviceMode ? this._store.currentDeviceId() : this._store.commandTarget(spec.id)?.activity_id ?? this._store.currentActivityId();
    if (isLongPressEvent(ev)) {
      if (this._assist.active) {
        this._assist.setStatus(str().assist.notCaptured);
      }
      this._store.triggerCommandPulse();
      this._control(this._store.sendLongPress(spec.cmd, targetDeviceId), onFail);
      return;
    }
    if (holdRepeatIndexOf(ev) <= 1) {
      this._assist.recordClick({
        label: keyAccessibleLabel(spec),
        commandId: spec.cmd,
        deviceId: targetDeviceId ?? null,
        commandType: "assigned",
        icon: spec.color ? null : spec.icon || null,
        deviceMode,
        deviceName: deviceMode ? this._store.deviceNameForId(targetDeviceId) : null
      });
    }
    this._store.triggerCommandPulse();
    this._control(this._store.sendCommand(spec.cmd, targetDeviceId), onFail);
  }
  _onShortcutPress(slot) {
    if (slot.commandId == null) return;
    const deviceId = this._store.currentDeviceId();
    if (deviceId == null) return;
    this._assist.recordClick({
      label: slot.label,
      commandId: slot.commandId,
      deviceId,
      commandType: "favorite",
      icon: slot.icon,
      deviceMode: true,
      deviceName: this._store.deviceNameForId(deviceId)
    });
    this._store.triggerCommandPulse();
    this._control(this._store.sendCommand(slot.commandId, deviceId));
  }
  _onCommandItem(command) {
    const deviceId = this._store.currentDeviceId();
    if (deviceId == null) return;
    this._assist.recordClick({
      label: command.name,
      commandId: command.command_id,
      deviceId,
      commandType: "favorite",
      icon: null,
      deviceMode: true,
      deviceName: this._store.deviceNameForId(deviceId)
    });
    this._store.triggerCommandPulse();
    this._control(this._store.sendCommand(command.command_id, deviceId));
  }
  updated(_changed) {
    const themeChanged = this._applyLocalTheme(String(this._store.config?.theme ?? ""));
    if (themeChanged || this._lastGroupRadius == null) this._updateGroupRadius();
    this._applyHostSizing();
    if (this._lastLayoutSignature != null) {
      this._maybeAnimateLayoutChange(this._lastLayoutSignature);
    }
    if (this._drawerMeasurePending) {
      this._drawerMeasurePending = false;
      this._updateDrawerDirection();
    }
    this._syncLayering();
    this._syncLoadIndicator();
  }
};
SofabatonRemoteCard.styles = [
  r(REMOTE_CARD_CSS),
  // The legacy wrappers were plain divs; custom-element hosts default to
  // inline, so pin the block display the layout expects.
  i`
      sb-key-button {
        display: block;
      }
    `
];

// remote-card/src/remote-card-translations/ar.ts
var isolate = (value) => `\u2068${value}\u2069`;
var SOFABATON = isolate("Sofabaton");
var MQTT = isolate("MQTT");
var MQTT_DISCOVERY = isolate("MQTT Discovery");
var YAML = isolate("YAML");
var LOVELACE = isolate("Lovelace");
var DVR = isolate("DVR");
var ABC = isolate("A/B/C");
var REMOTE_CARD_STRINGS_AR = {
  card: {
    selectEntityError: `\u0627\u062E\u062A\u0631 \u0643\u064A\u0627\u0646 \u062C\u0647\u0627\u0632 \u062A\u062D\u0643\u0645 \u0639\u0646 \u0628\u064F\u0639\u062F \u0645\u0646 ${SOFABATON}`,
    remoteUnavailable: `\u062C\u0647\u0627\u0632 \u0627\u0644\u062A\u062D\u0643\u0645 \u0639\u0646 \u0628\u064F\u0639\u062F \u063A\u064A\u0631 \u0645\u062A\u0627\u062D (\u0642\u062F \u064A\u0643\u0648\u0646 \u062A\u0637\u0628\u064A\u0642 ${SOFABATON} \u0645\u062A\u0635\u0644\u064B\u0627).`,
    noActivitiesWarning: "\u0644\u0645 \u064A\u062A\u0645 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u0623\u064A \u0623\u0646\u0634\u0637\u0629 \u0641\u064A \u0633\u0645\u0627\u062A \u062C\u0647\u0627\u0632 \u0627\u0644\u062A\u062D\u0643\u0645 \u0639\u0646 \u0628\u064F\u0639\u062F.",
    noMacros: "\u0644\u0627 \u062A\u062A\u0648\u0641\u0631 \u0623\u064A \u0648\u062D\u062F\u0627\u062A \u0645\u0627\u0643\u0631\u0648",
    noFavorites: "\u0644\u0627 \u062A\u062A\u0648\u0641\u0631 \u0623\u064A \u0645\u0641\u0636\u0644\u0627\u062A",
    noCommands: "\u0644\u0627 \u062A\u062A\u0648\u0641\u0631 \u0623\u064A \u0623\u0648\u0627\u0645\u0631",
    // Tab label only: the space-budgeted drawer tab keeps the short form
    // (the longer "وحدات الماكرو" stays in the editor strings below).
    macrosTab: "\u0627\u0644\u0645\u0627\u0643\u0631\u0648",
    favoritesTab: "\u0627\u0644\u0645\u0641\u0636\u0644\u0627\u062A",
    commandsTab: "\u0627\u0644\u0623\u0648\u0627\u0645\u0631",
    powerButton: "\u062A\u0628\u062F\u064A\u0644 \u0627\u0644\u062A\u0634\u063A\u064A\u0644/\u0627\u0644\u0625\u064A\u0642\u0627\u0641",
    activitySelectLabel: "\u0627\u0644\u0646\u0634\u0627\u0637",
    deviceSelectLabel: "\u0627\u0644\u062C\u0647\u0627\u0632",
    selectDevice: "\u0627\u062E\u062A\u0631 \u062C\u0647\u0627\u0632\u064B\u0627",
    allDevicesLayout: "\u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A \u0644\u0644\u0623\u062C\u0647\u0632\u0629",
    filterCommands: "\u062A\u0635\u0641\u064A\u0629 \u0627\u0644\u0623\u0648\u0627\u0645\u0631",
    switchToDeviceMode: "\u0627\u0644\u062A\u0628\u062F\u064A\u0644 \u0625\u0644\u0649 \u0648\u0636\u0639 \u0627\u0644\u0623\u062C\u0647\u0632\u0629",
    switchToActivityMode: "\u0627\u0644\u062A\u0628\u062F\u064A\u0644 \u0625\u0644\u0649 \u0648\u0636\u0639 \u0627\u0644\u0623\u0646\u0634\u0637\u0629",
    deviceKeymapMissing: `\u0623\u0648\u0627\u0645\u0631 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632 \u063A\u064A\u0631 \u0645\u062E\u0632\u0651\u0646\u0629 \u0645\u0624\u0642\u062A\u064B\u0627 \u0628\u0639\u062F. \u062D\u062F\u0650\u0651\u062B \u0627\u0644\u062C\u0647\u0627\u0632 \u0645\u0646 \u062A\u0628\u0648\u064A\u0628 ${isolate("Hub")} \u0641\u064A ${isolate("Sofabaton Control Panel")}\u060C \u062B\u0645 \u0623\u0639\u062F \u062A\u062D\u0645\u064A\u0644 \u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0639\u0644\u0648\u0645\u0627\u062A.`,
    deviceKeymapError: "\u062A\u0639\u0630\u0651\u0631 \u062A\u062D\u0645\u064A\u0644 \u0623\u0648\u0627\u0645\u0631 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632.",
    deviceKeymapMissingServer: `\u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0641\u064A \u0643\u062A\u0627\u0644\u0648\u062C ${isolate("Hub")}. \u062D\u062F\u0650\u0651\u062B ${isolate("Hub")} \u0641\u064A \u0644\u0648\u062D\u0629 \u062A\u062D\u0643\u0645 ${SOFABATON}\u060C \u062B\u0645 \u0623\u0639\u062F \u062A\u062D\u0645\u064A\u0644 \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062D\u0629.`,
    serverReadFailed: `\u062A\u0639\u0630\u0651\u0631 \u062A\u062D\u0645\u064A\u0644 \u0628\u064A\u0627\u0646\u0627\u062A ${isolate("Hub")} \u0645\u0646 \u0627\u0644\u062E\u0627\u062F\u0645. \u062A\u062D\u0642\u0651\u0642 \u0645\u0646 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0648\u062D\u0627\u0648\u0644 \u0645\u062C\u062F\u062F\u064B\u0627.`,
    controlRefused: "\u062A\u0639\u0630\u0651\u0631 \u062A\u0646\u0641\u064A\u0630 \u0627\u0644\u0623\u0645\u0631. \u062D\u0627\u0648\u0644 \u0645\u062C\u062F\u062F\u064B\u0627.",
    poweredOff: "\u0645\u064F\u0637\u0641\u0623",
    defaultLayout: "\u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A \u0644\u0644\u0623\u0646\u0634\u0637\u0629",
    activityFallback: (id) => `\u0627\u0644\u0646\u0634\u0627\u0637 ${isolate(id)}`,
    deviceFallback: (id) => `\u0627\u0644\u062C\u0647\u0627\u0632 ${isolate(id)}`,
    pickerName: `\u062C\u0647\u0627\u0632 \u0627\u0644\u062A\u062D\u0643\u0645 \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A \u0645\u0646 ${SOFABATON}`,
    pickerDescription: `\u062C\u0647\u0627\u0632 \u062A\u062D\u0643\u0645 \u0639\u0646 \u0628\u064F\u0639\u062F \u0642\u0627\u0628\u0644 \u0644\u0644\u062A\u062E\u0635\u064A\u0635 \u0644\u062A\u0643\u0627\u0645\u0644 ${isolate("Sofabaton X1 / X1S / X2")}.`
  },
  sidebar: {
    title: "\u062C\u0647\u0627\u0632 \u062A\u062D\u0643\u0645 \u0627\u0641\u062A\u0631\u0627\u0636\u064A",
    controlPanel: "\u0644\u0648\u062D\u0629 \u0627\u0644\u062A\u062D\u0643\u0645",
    hubMenu: `\u0627\u062E\u062A\u064A\u0627\u0631 ${isolate("Hub")}`,
    back: "\u0631\u062C\u0648\u0639",
    hubReachable: "\u0645\u062A\u0635\u0644",
    linkMissing: (name) => `\u062A\u0639\u0630\u0651\u0631 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 ${isolate("Hub")} \u0627\u0644\u0645\u062D\u062F\u0651\u062F \u0641\u064A \u0627\u0644\u0631\u0627\u0628\u0637. \u064A\u062A\u0645 \u0627\u0644\u0622\u0646 \u0639\u0631\u0636 ${isolate(name)}.`,
    hubUnreachable: "\u063A\u064A\u0631 \u0645\u062A\u0635\u0644",
    noHubs: `\u0644\u0645 \u064A\u062A\u0645 \u0625\u0639\u062F\u0627\u062F \u0623\u064A ${isolate("Hub")} \u0645\u0646 ${SOFABATON} \u0628\u0639\u062F.`,
    hubUnavailable: `${isolate("Hub")} \u063A\u064A\u0631 \u0645\u062A\u0627\u062D`,
    remoteUnavailable: `\u062C\u0647\u0627\u0632 \u0627\u0644\u062A\u062D\u0643\u0645 \u0639\u0646 \u0628\u064F\u0639\u062F \u0627\u0644\u062E\u0627\u0635 \u0628\u0647\u0630\u0627 ${isolate("Hub")} \u063A\u064A\u0631 \u0645\u062A\u0627\u062D.`,
    controlPanelLoadFailed: "\u062A\u0639\u0630\u0651\u0631 \u062A\u062D\u0645\u064A\u0644 \u0644\u0648\u062D\u0629 \u0627\u0644\u062A\u062D\u0643\u0645. \u0623\u0639\u062F \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0635\u0641\u062D\u0629 \u0644\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0645\u062C\u062F\u062F\u064B\u0627.",
    activities: "\u0627\u0644\u0623\u0646\u0634\u0637\u0629",
    devices: "\u0627\u0644\u0623\u062C\u0647\u0632\u0629",
    allOff: "\u0625\u064A\u0642\u0627\u0641 \u0627\u0644\u0643\u0644",
    off: "\u0645\u0637\u0641\u0623",
    modeToggle: "\u0627\u0644\u062A\u0628\u062F\u064A\u0644 \u0628\u064A\u0646 \u0627\u0644\u0623\u0646\u0634\u0637\u0629 \u0648\u0627\u0644\u0623\u062C\u0647\u0632\u0629",
    numberPad: "\u0644\u0648\u062D\u0629 \u0627\u0644\u0623\u0631\u0642\u0627\u0645",
    touchpad: "\u0644\u0648\u062D\u0629 \u0627\u0644\u0644\u0645\u0633",
    touchpadKeyboard: "\u0627\u0633\u062A\u062E\u062F\u0645 \u0645\u0641\u0627\u062A\u064A\u062D \u0627\u0644\u0623\u0633\u0647\u0645 \u0644\u0644\u062A\u0646\u0642\u0644 \u0648\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u0625\u062F\u062E\u0627\u0644 \u0644\u0644\u062A\u0623\u0643\u064A\u062F",
    touchpadHelp: "\u0644\u0648\u062D\u0629 \u0627\u0644\u0644\u0645\u0633\u060C \u0627\u0633\u062D\u0628 \u0644\u0644\u062A\u0646\u0642\u0644 \u0648\u0627\u0646\u0642\u0631 \u0644\u0644\u062A\u0623\u0643\u064A\u062F",
    options: "\u062E\u064A\u0627\u0631\u0627\u062A \u062C\u0647\u0627\u0632 \u0627\u0644\u062A\u062D\u0643\u0645",
    navigation: "\u0627\u0644\u062A\u0646\u0642\u0644",
    directionPad: "\u0644\u0648\u062D\u0629 \u0627\u0644\u0627\u062A\u062C\u0627\u0647\u0627\u062A",
    showOnRemote: "\u0625\u0638\u0647\u0627\u0631 \u0639\u0644\u0649 \u062C\u0647\u0627\u0632 \u0627\u0644\u062A\u062D\u0643\u0645",
    abcButtons: `\u0627\u0644\u0623\u0632\u0631\u0627\u0631 ${isolate("A")} \u0648${isolate("B")} \u0648${isolate("C")}`,
    dvrExitButtons: `\u0632\u0631\u0651\u0627 ${DVR} \u0648${isolate("EXIT")}`,
    colorButtons: "\u0623\u0632\u0631\u0627\u0631 \u0627\u0644\u0623\u0644\u0648\u0627\u0646",
    pullHandle: "\u0641\u062A\u062D \u0627\u0644\u0645\u0641\u0636\u0644\u0627\u062A \u0648\u0648\u062D\u062F\u0627\u062A \u0627\u0644\u0645\u0627\u0643\u0631\u0648",
    pullHandleCommands: "\u0641\u062A\u062D \u0627\u0644\u0623\u0648\u0627\u0645\u0631",
    close: "\u0625\u063A\u0644\u0627\u0642",
    pinToDock: (name) => `\u062A\u062B\u0628\u064A\u062A ${isolate(name)} \u0641\u064A \u0627\u0644\u0634\u0631\u064A\u0637 \u0627\u0644\u0633\u0641\u0644\u064A`,
    pinnedToDock: (name) => `${isolate(name)}\u060C \u0645\u062B\u0628\u0651\u062A \u0641\u064A \u0627\u0644\u0634\u0631\u064A\u0637 \u0627\u0644\u0633\u0641\u0644\u064A`,
    dockShortcut: "\u0627\u062E\u062A\u0635\u0627\u0631 \u0627\u0644\u0634\u0631\u064A\u0637 \u0627\u0644\u0633\u0641\u0644\u064A",
    dockSwap: "\u062A\u0628\u062F\u064A\u0644 \u0627\u0644\u062C\u0627\u0646\u0628",
    dockOnLeft: "\u0639\u0644\u0649 \u0627\u0644\u064A\u0633\u0627\u0631",
    dockOnRight: "\u0639\u0644\u0649 \u0627\u0644\u064A\u0645\u064A\u0646",
    unpin: "\u0625\u0644\u063A\u0627\u0621 \u0627\u0644\u062A\u062B\u0628\u064A\u062A",
    dockFull: "\u0627\u0644\u0634\u0631\u064A\u0637 \u0627\u0644\u0633\u0641\u0644\u064A \u0645\u0645\u062A\u0644\u0626",
    dockIcon: "\u0627\u0644\u0623\u064A\u0642\u0648\u0646\u0629",
    starting: "\u062C\u0627\u0631\u064D \u0627\u0644\u0628\u062F\u0621",
    poweringOff: "\u062C\u0627\u0631\u064D \u0627\u0644\u0625\u064A\u0642\u0627\u0641",
    working: "\u062C\u0627\u0631\u064D \u0627\u0644\u0639\u0645\u0644",
    appConnected: "\u062A\u0637\u0628\u064A\u0642 \u2068Sofabaton\u2069 \u0645\u062A\u0635\u0644",
    operations: {
      backup_restore: "\u062C\u0627\u0631\u064D \u0627\u0633\u062A\u0639\u0627\u062F\u0629 \u0627\u0644\u0646\u0633\u062E\u0629 \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629",
      cache_refresh: `\u062C\u0627\u0631\u064D \u062A\u062D\u062F\u064A\u062B \u0630\u0627\u0643\u0631\u0629 ${isolate("Hub")} \u0627\u0644\u0645\u0624\u0642\u062A\u0629`,
      entity_sync: `\u062C\u0627\u0631\u064D \u0627\u0644\u0645\u0632\u0627\u0645\u0646\u0629 \u0645\u0639 ${isolate("Hub")}`,
      backup_export: "\u062C\u0627\u0631\u064D \u0625\u0646\u0634\u0627\u0621 \u0627\u0644\u0646\u0633\u062E\u0629 \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629",
      wifi_deploy: `\u062C\u0627\u0631\u064D \u0645\u0632\u0627\u0645\u0646\u0629 ${isolate("Wifi Commands")}`
    }
  },
  assist: {
    label: "\u0627\u0644\u062A\u0642\u0627\u0637 \u0627\u0644\u0623\u0632\u0631\u0627\u0631",
    waiting: "\u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0636\u063A\u0637\u0629 \u0632\u0631",
    exitEditMode: "\u063A\u0627\u062F\u0631 \u0648\u0636\u0639 \u0627\u0644\u062A\u062D\u0631\u064A\u0631 \u0644\u0644\u0628\u062F\u0621",
    captured: (label) => `\u062A\u0645 \u0627\u0644\u062A\u0642\u0627\u0637 \u0627\u0644\u0623\u0645\u0631: ${isolate(label)}`,
    notCaptured: "\u0644\u0645 \u064A\u062A\u0645 \u0627\u0644\u062A\u0642\u0627\u0637 \u0623\u064A \u0623\u0645\u0631.",
    working: "\u062C\u0627\u0631\u064D \u0627\u0644\u0639\u0645\u0644\u2026",
    triggersReady: "\u0627\u0644\u0645\u0634\u063A\u0651\u0644\u0627\u062A \u062C\u0627\u0647\u0632\u0629 \u0644\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645",
    createTriggers: `\u0625\u0646\u0634\u0627\u0621 \u0645\u0634\u063A\u0651\u0644\u0627\u062A ${MQTT_DISCOVERY}`,
    startCapturing: "\u0628\u062F\u0621 \u0627\u0644\u062A\u0642\u0627\u0637 \u0627\u0644\u0623\u0648\u0627\u0645\u0631",
    deviceDetectedTitle: `\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u062C\u0647\u0627\u0632 ${MQTT} \u0645\u0646 ${SOFABATON}.`,
    close: "\u0625\u063A\u0644\u0627\u0642",
    alsoActivityTriggers: "\u0625\u0646\u0634\u0627\u0621 \u0645\u0634\u063A\u0651\u0644\u0627\u062A \u0623\u064A\u0636\u064B\u0627 \u0639\u0646\u062F \u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0646\u0634\u0627\u0637.",
    seeDocs: "\u0639\u0631\u0636 \u0648\u062B\u0627\u0626\u0642 \u0647\u0630\u0647 \u0627\u0644\u0645\u064A\u0632\u0629.",
    dontShowAgain: "\u0639\u062F\u0645 \u0625\u0638\u0647\u0627\u0631 \u0647\u0630\u0647 \u0627\u0644\u0631\u0633\u0627\u0644\u0629 \u0645\u062C\u062F\u062F\u064B\u0627 \u0644\u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632 \u062E\u0644\u0627\u0644 \u0647\u0630\u0647 \u0627\u0644\u062C\u0644\u0633\u0629.",
    detectedDevice: (name) => `\u062C\u0647\u0627\u0632 ${MQTT} \u0627\u0644\u0645\u0643\u062A\u0634\u0641: ${isolate(name)}.`,
    lastCommand: (name) => `\u0622\u062E\u0631 \u0623\u0645\u0631: ${isolate(name)}.`,
    existingTriggers: `\u062A\u0645 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u0645\u0634\u063A\u0651\u0644\u0627\u062A \u0623\u062A\u0645\u062A\u0629 ${MQTT} \u0645\u0648\u062C\u0648\u062F\u0629 \u0645\u0633\u0628\u0642\u064B\u0627.`,
    noMqttCommands: `\u0644\u0645 \u064A\u062A\u0645 \u0627\u0643\u062A\u0634\u0627\u0641 \u0623\u064A \u0623\u0648\u0627\u0645\u0631 ${MQTT} \u062D\u062A\u0649 \u0627\u0644\u0622\u0646`,
    deviceFallback: (id) => `\u0627\u0644\u062C\u0647\u0627\u0632 ${isolate(id)}`,
    unknownDevice: "\u062C\u0647\u0627\u0632 \u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641",
    commandFallback: (id) => `\u0627\u0644\u0623\u0645\u0631 ${isolate(id)}`,
    createdTriggers: (count, deviceLabel) => `\u062A\u0645 \u0625\u0646\u0634\u0627\u0621 \u0645\u0634\u063A\u0651\u0644\u0627\u062A ${MQTT_DISCOVERY} \u0644\u0640 ${isolate(deviceLabel)}\u060C \u0648\u0639\u062F\u062F\u0647\u0627 ${isolate(count)}`,
    createdActivityTriggers: (count) => `\u062A\u0645 \u0625\u0646\u0634\u0627\u0621 \u0645\u0634\u063A\u0651\u0644\u0627\u062A \u0646\u0634\u0627\u0637 \u0644\u0640 ${isolate("X2 \u2192 Activities")}\u060C \u0648\u0639\u062F\u062F\u0647\u0627 ${isolate(count)}`,
    plusActivityTriggers: (count) => `\u060C \u0628\u0627\u0644\u0625\u0636\u0627\u0641\u0629 \u0625\u0644\u0649 \u0645\u0634\u063A\u0651\u0644\u0627\u062A \u0627\u0644\u0646\u0634\u0627\u0637\u060C \u0648\u0639\u062F\u062F\u0647\u0627 ${isolate(count)}`,
    allTriggersExist: (deviceLabel) => `\u062C\u0645\u064A\u0639 \u0645\u0634\u063A\u0651\u0644\u0627\u062A ${MQTT_DISCOVERY} \u0627\u0644\u062E\u0627\u0635\u0629 \u0628\u0640 ${isolate(deviceLabel)} \u0645\u0648\u062C\u0648\u062F\u0629 \u0628\u0627\u0644\u0641\u0639\u0644`,
    buttonFallback: "\u0632\u0631",
    activityFallbackLabel: "\u0627\u0644\u0646\u0634\u0627\u0637",
    unknown: "\u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641",
    automationAssistName: "\u0645\u0633\u0627\u0639\u062F \u0627\u0644\u0623\u062A\u0645\u062A\u0629",
    notification: {
      title: "\u{1F6E0}\uFE0F \u0645\u0633\u0627\u0639\u062F \u0627\u0644\u0623\u062A\u0645\u062A\u0629",
      eventButton: (label) => `\u0627\u0644\u0632\u0631: ${isolate(label)}`,
      eventCommand: (label) => `\u0627\u0644\u0623\u0645\u0631: ${isolate(label)}`,
      eventActivity: (label) => `\u062A\u063A\u064A\u064A\u0631 \u0627\u0644\u0646\u0634\u0627\u0637: ${isolate(label)}`,
      eventOther: (label) => `\u0627\u0644\u062D\u062F\u062B: ${isolate(label)}`,
      header: (activityName, eventLabel) => `**\u0627\u0644\u0646\u0634\u0627\u0637: ${isolate(activityName)} \u2022 ${isolate(eventLabel)}**`,
      headerDevice: (deviceName, eventLabel) => `**\u0627\u0644\u062C\u0647\u0627\u0632: ${isolate(deviceName)} \u2022 ${isolate(eventLabel)}**`,
      lovelaceHeading: `\u{1F4CB} **\u0643\u0648\u062F \u0632\u0631 ${LOVELACE}**`,
      lovelaceCopy: `*\u0627\u0646\u0633\u062E \u0647\u0630\u0627 \u0625\u0644\u0649 ${YAML} \u0627\u0644\u062E\u0627\u0635 \u0628\u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0639\u0644\u0648\u0645\u0627\u062A:*`,
      serviceHeading: "\u2699\uFE0F **\u0627\u0633\u062A\u062F\u0639\u0627\u0621 \u062E\u062F\u0645\u0629 (\u0623\u062A\u0645\u062A\u0629)**",
      serviceCopy: "*\u0627\u0633\u062A\u062E\u062F\u0645 \u0647\u0630\u0627 \u0641\u064A \u0627\u0644\u0628\u0631\u0627\u0645\u062C \u0627\u0644\u0646\u0635\u064A\u0629 \u0623\u0648 \u0639\u0645\u0644\u064A\u0627\u062A \u0627\u0644\u0623\u062A\u0645\u062A\u0629:*"
    }
  },
  editor: {
    fieldLabels: {
      entity: `\u0627\u062E\u062A\u0631 \u0643\u064A\u0627\u0646 \u062C\u0647\u0627\u0632 \u062A\u062D\u0643\u0645 \u0639\u0646 \u0628\u064F\u0639\u062F \u0645\u0646 ${SOFABATON}`,
      theme: "\u062A\u0637\u0628\u064A\u0642 \u0633\u0645\u0629 \u0639\u0644\u0649 \u0627\u0644\u0628\u0637\u0627\u0642\u0629",
      use_background_override: "\u062A\u062E\u0635\u064A\u0635 \u0644\u0648\u0646 \u0627\u0644\u062E\u0644\u0641\u064A\u0629",
      background_override: "\u0627\u062E\u062A\u064A\u0627\u0631 \u0644\u0648\u0646 \u0627\u0644\u062E\u0644\u0641\u064A\u0629",
      max_width: "\u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 \u0644\u0639\u0631\u0636 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 (\u0628\u0643\u0633\u0644)",
      key_style: "\u0646\u0645\u0637 \u0627\u0644\u0623\u0632\u0631\u0627\u0631"
    },
    generalOptionsTitle: "\u0627\u0644\u062E\u064A\u0627\u0631\u0627\u062A \u0627\u0644\u0639\u0627\u0645\u0629",
    keyCapture: "\u0627\u0644\u062A\u0642\u0627\u0637 \u0627\u0644\u0623\u0632\u0631\u0627\u0631",
    keyCaptureDescription: `\u0623\u0631\u0633\u0644 \u0636\u063A\u0637\u0627\u062A \u0627\u0644\u0623\u0632\u0631\u0627\u0631 \u0625\u0644\u0649 \u062C\u0647\u0627\u0632 ${isolate("Hub")} \u0644\u0625\u0646\u0634\u0627\u0621 ${YAML} \u062C\u0627\u0647\u0632 \u0644\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u0641\u064A \u0623\u0632\u0631\u0627\u0631 \u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0648\u0639\u0645\u0644\u064A\u0627\u062A \u0627\u0644\u0623\u062A\u0645\u062A\u0629.`,
    keyCaptureLearnMore: "\u062A\u0639\u0631\u0651\u0641 \u0639\u0644\u0649 \u0627\u0644\u0645\u0632\u064A\u062F \u062D\u0648\u0644 \u0627\u0644\u062A\u0642\u0627\u0637 \u0627\u0644\u0623\u0632\u0631\u0627\u0631",
    keyCaptureDocsAria: "\u0648\u062B\u0627\u0626\u0642 \u0627\u0644\u062A\u0642\u0627\u0637 \u0627\u0644\u0623\u0632\u0631\u0627\u0631",
    stylingOptions: "\u062E\u064A\u0627\u0631\u0627\u062A \u0627\u0644\u0645\u0638\u0647\u0631",
    keyStyleFlat: "\u0645\u0633\u0637\u062D (\u0628\u0646\u0641\u0633 \u0644\u0648\u0646 \u062E\u0644\u0641\u064A\u0629 \u0627\u0644\u0628\u0637\u0627\u0642\u0629)",
    keyStyleTinted: "\u0645\u0644\u0648\u0651\u0646 (\u062A\u062A\u0645\u064A\u0632 \u0627\u0644\u0623\u0632\u0631\u0627\u0631 \u0639\u0646 \u0627\u0644\u062E\u0644\u0641\u064A\u0629)",
    keyStyleElevated: "\u0645\u0631\u062A\u0641\u0639 (\u0645\u0644\u0648\u0651\u0646 \u0645\u0639 \u0638\u0644)",
    keyStyleGlossy: "\u0644\u0627\u0645\u0639 (\u0623\u0632\u0631\u0627\u0631 \u0644\u0627\u0645\u0639\u0629 \u0645\u0642\u0648\u0651\u0633\u0629)",
    tintedPanels: "\u062E\u0644\u0641\u064A\u0627\u062A \u0645\u0644\u0648\u0651\u0646\u0629",
    tintedPanelsDescription: "\u064A\u0639\u0631\u0636 \u062E\u0644\u0641\u064A\u0629 \u0645\u0644\u0648\u0651\u0646\u0629 \u062E\u0644\u0641 \u0643\u0644 \u0645\u062C\u0645\u0648\u0639\u0629 \u0623\u0632\u0631\u0627\u0631.",
    layoutOptions: "\u062E\u064A\u0627\u0631\u0627\u062A \u0627\u0644\u062A\u062E\u0637\u064A\u0637",
    layoutSelectLabel: "\u0627\u0644\u062A\u062E\u0637\u064A\u0637",
    defaultLayoutOption: "\u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A \u0644\u0644\u0623\u0646\u0634\u0637\u0629",
    allDevicesOption: "\u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A \u0644\u0644\u0623\u062C\u0647\u0632\u0629",
    commands: "\u0627\u0644\u0623\u0648\u0627\u0645\u0631",
    power: "\u0632\u0631 \u0627\u0644\u062A\u0634\u063A\u064A\u0644/\u0627\u0644\u0625\u064A\u0642\u0627\u0641",
    modeToggle: "\u0632\u0631 \u062A\u0628\u062F\u064A\u0644 \u0627\u0644\u0648\u0636\u0639",
    deviceModeDescription: `\u062A\u062D\u0643\u0651\u0645 \u0641\u064A \u062C\u0647\u0627\u0632 \u0648\u0627\u062D\u062F \u062A\u0645 \u0625\u0639\u062F\u0627\u062F\u0647 \u0639\u0644\u0649 \u062C\u0647\u0627\u0632 ${isolate("Hub")}\u060C \u0628\u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u062A\u0639\u064A\u064A\u0646\u0627\u062A \u0623\u0632\u0631\u0627\u0631\u0647 \u0648\u0642\u0627\u0626\u0645\u0629 \u0623\u0648\u0627\u0645\u0631\u0647 \u0627\u0644\u0643\u0627\u0645\u0644\u0629.`,
    longPress: "\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062A\u0643\u0631\u0627\u0631 \u0639\u0646\u062F \u0627\u0644\u0636\u063A\u0637 \u0627\u0644\u0645\u0637\u0648\u0651\u0644",
    longPressDescription: "\u0627\u0636\u063A\u0637 \u0645\u0637\u0648\u0651\u0644\u064B\u0627 \u0639\u0644\u0649 \u0623\u062D\u062F \u0627\u0644\u0623\u0632\u0631\u0627\u0631 \u0627\u0644\u0645\u062D\u062F\u062F\u0629 \u0644\u0625\u0631\u0633\u0627\u0644 \u0623\u0645\u0631\u0647 \u0628\u0634\u0643\u0644 \u0645\u062A\u0643\u0631\u0631\u060C \u0643\u0645\u0627 \u0641\u064A \u062C\u0647\u0627\u0632 \u0627\u0644\u062A\u062D\u0643\u0645 \u0627\u0644\u0641\u0639\u0644\u064A.",
    longPressButtons: "\u0627\u0644\u0623\u0632\u0631\u0627\u0631",
    enableDeviceMode: "\u062A\u0641\u0639\u064A\u0644 \u0648\u0636\u0639 \u0627\u0644\u0623\u062C\u0647\u0632\u0629",
    initialView: "\u0627\u0644\u0639\u0631\u0636 \u0627\u0644\u0623\u0648\u0644\u064A",
    initialViewHelper: "\u0645\u0627 \u062A\u0639\u0631\u0636\u0647 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 \u0639\u0646\u062F \u0641\u062A\u062D\u0647\u0627",
    openOnCurrentActivity: "\u0627\u0644\u0646\u0634\u0627\u0637 \u0627\u0644\u062D\u0627\u0644\u064A",
    macrosFavoritesAsRows: "\u0639\u0631\u0636 \u0648\u062D\u062F\u0627\u062A \u0627\u0644\u0645\u0627\u0643\u0631\u0648 \u0648\u0627\u0644\u0645\u0641\u0636\u0644\u0627\u062A \u0641\u064A \u0635\u0641\u0648\u0641",
    commandsAsRows: "\u0639\u0631\u0636 \u0627\u0644\u0623\u0648\u0627\u0645\u0631 \u0641\u064A \u0635\u0641\u0648\u0641",
    favoriteDeviceNames: "\u0625\u0638\u0647\u0627\u0631 \u0623\u0633\u0645\u0627\u0621 \u0627\u0644\u0623\u062C\u0647\u0632\u0629",
    rowOptions: (groupLabel2) => `\u062E\u064A\u0627\u0631\u0627\u062A ${groupLabel2}`,
    visibleRows: "\u0627\u0644\u0635\u0641\u0648\u0641 \u0627\u0644\u0645\u0631\u0626\u064A\u0629",
    moveGroupUp: (groupLabel2) => `\u0646\u0642\u0644 ${isolate(groupLabel2)} \u0625\u0644\u0649 \u0627\u0644\u0623\u0639\u0644\u0649`,
    moveGroupDown: (groupLabel2) => `\u0646\u0642\u0644 ${isolate(groupLabel2)} \u0625\u0644\u0649 \u0627\u0644\u0623\u0633\u0641\u0644`,
    fewerVisibleRows: "\u0635\u0641\u0648\u0641 \u0645\u0631\u0626\u064A\u0629 \u0623\u0642\u0644",
    moreVisibleRows: "\u0635\u0641\u0648\u0641 \u0645\u0631\u0626\u064A\u0629 \u0623\u0643\u062B\u0631",
    reorderGroupHandle: (groupLabel2) => `\u0625\u0639\u0627\u062F\u0629 \u062A\u0631\u062A\u064A\u0628 ${isolate(groupLabel2)} (\u0645\u0641\u0627\u062A\u064A\u062D \u0627\u0644\u0623\u0633\u0647\u0645)`,
    macros: "\u0648\u062D\u062F\u0627\u062A \u0627\u0644\u0645\u0627\u0643\u0631\u0648",
    favorites: "\u0627\u0644\u0645\u0641\u0636\u0644\u0627\u062A",
    volume: "\u0645\u0633\u062A\u0648\u0649 \u0627\u0644\u0635\u0648\u062A",
    channel: "\u0627\u0644\u0642\u0646\u0627\u0629",
    mediaControls: "\u0627\u0644\u062A\u0634\u063A\u064A\u0644",
    dvr: DVR,
    numpad: "\u0644\u0648\u062D\u0629 \u0627\u0644\u0623\u0631\u0642\u0627\u0645",
    touchpad: "\u0644\u0648\u062D\u0629 \u0627\u0644\u0644\u0645\u0633",
    resetDefaultLayout: "\u0625\u0639\u0627\u062F\u0629 \u0636\u0628\u0637 \u0627\u0644\u062A\u062E\u0637\u064A\u0637",
    shortcutSlotLeft: "\u0627\u0644\u0627\u062E\u062A\u0635\u0627\u0631 \u0627\u0644\u0623\u064A\u0633\u0631",
    shortcutSlotMiddle: "\u0627\u0644\u0627\u062E\u062A\u0635\u0627\u0631 \u0627\u0644\u0623\u0648\u0633\u0637",
    shortcutSlotRight: "\u0627\u0644\u0627\u062E\u062A\u0635\u0627\u0631 \u0627\u0644\u0623\u064A\u0645\u0646",
    shortcutIcon: "\u0627\u0644\u0623\u064A\u0642\u0648\u0646\u0629",
    shortcutCommand: "\u0627\u0644\u0623\u0645\u0631",
    shortcutReset: "\u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u0636\u0628\u0637",
    shortcutCommandMissing: (id) => `\u0627\u0644\u0623\u0645\u0631 ${isolate(id)} (\u0645\u0641\u0642\u0648\u062F)`,
    shortcutsCommandsLoading: "\u062C\u0627\u0631\u064D \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0623\u0648\u0627\u0645\u0631\u2026",
    shortcutsCommandsUnavailable: `\u0623\u0648\u0627\u0645\u0631 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632 \u063A\u064A\u0631 \u0645\u062E\u0632\u0651\u0646\u0629 \u0645\u0624\u0642\u062A\u064B\u0627 \u0628\u0639\u062F. \u062D\u062F\u0650\u0651\u062B \u0627\u0644\u062C\u0647\u0627\u0632 \u0645\u0646 \u062A\u0628\u0648\u064A\u0628 ${isolate("Hub")} \u0641\u064A ${isolate("Sofabaton Control Panel")}\u060C \u062B\u0645 \u0623\u0639\u062F \u062A\u062D\u0645\u064A\u0644 \u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0639\u0644\u0648\u0645\u0627\u062A.`,
    shortcutsCommandsError: "\u062A\u0639\u0630\u0651\u0631 \u062A\u062D\u0645\u064A\u0644 \u0623\u0648\u0627\u0645\u0631 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632. \u0623\u0639\u062F \u062A\u062D\u0645\u064A\u0644 \u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0648\u062D\u0627\u0648\u0644 \u0645\u062C\u062F\u062F\u064B\u0627.",
    noteDefaultLayout: "\u064A\u064F\u0633\u062A\u062E\u062F\u0645 \u0644\u0644\u0623\u0646\u0634\u0637\u0629 \u0627\u0644\u062A\u064A \u0644\u064A\u0633 \u0644\u0647\u0627 \u062A\u062E\u0637\u064A\u0637 \u062E\u0627\u0635",
    noteDeviceDefaultLayout: "\u064A\u064F\u0633\u062A\u062E\u062F\u0645 \u0644\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062A\u064A \u0644\u064A\u0633 \u0644\u0647\u0627 \u062A\u062E\u0637\u064A\u0637 \u062E\u0627\u0635",
    noteCustomActivityLayout: "\u062A\u062E\u0637\u064A\u0637 \u0623\u0646\u0634\u0637\u0629 \u0645\u062E\u0635\u0651\u0635 \u0642\u064A\u062F \u0627\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645",
    noteCustomDeviceLayout: "\u062A\u062E\u0637\u064A\u0637 \u0623\u062C\u0647\u0632\u0629 \u0645\u062E\u0635\u0651\u0635 \u0642\u064A\u062F \u0627\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645",
    noteUsingActivityDefault: "\u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A \u0644\u0644\u0623\u0646\u0634\u0637\u0629 \u0642\u064A\u062F \u0627\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645",
    noteUsingDeviceDefault: "\u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u0627\u0641\u062A\u0631\u0627\u0636\u064A \u0644\u0644\u0623\u062C\u0647\u0632\u0629 \u0642\u064A\u062F \u0627\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645"
  },
  groups: {
    activity: "\u0627\u0644\u0646\u0634\u0627\u0637/\u0627\u0644\u062C\u0647\u0627\u0632",
    macro_favorites: "\u0648\u062D\u062F\u0627\u062A \u0627\u0644\u0645\u0627\u0643\u0631\u0648 \u0648\u0627\u0644\u0645\u0641\u0636\u0644\u0627\u062A",
    macros_row: "\u0635\u0641 \u0648\u062D\u062F\u0627\u062A \u0627\u0644\u0645\u0627\u0643\u0631\u0648",
    favorites_row: "\u0635\u0641 \u0627\u0644\u0645\u0641\u0636\u0644\u0627\u062A",
    dpad: "\u0644\u0648\u062D\u0629 \u0627\u0644\u0627\u062A\u062C\u0627\u0647\u0627\u062A",
    nav: "\u0627\u0644\u0631\u062C\u0648\u0639/\u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629/\u0627\u0644\u0642\u0627\u0626\u0645\u0629",
    mid: "\u0645\u0633\u062A\u0648\u0649 \u0627\u0644\u0635\u0648\u062A/\u0627\u0644\u0642\u0646\u0627\u0629",
    media: "\u0627\u0644\u062A\u0634\u063A\u064A\u0644",
    colors: "\u0623\u0632\u0631\u0627\u0631 \u0627\u0644\u0623\u0644\u0648\u0627\u0646",
    abc: ABC,
    shortcuts: "\u0627\u0644\u0627\u062E\u062A\u0635\u0627\u0631\u0627\u062A"
  },
  keys: {
    up: "\u0623\u0639\u0644\u0649",
    down: "\u0623\u0633\u0641\u0644",
    left: "\u064A\u0633\u0627\u0631",
    right: "\u064A\u0645\u064A\u0646",
    ok: "\u0645\u0648\u0627\u0641\u0642",
    back: "\u0631\u062C\u0648\u0639",
    home: "\u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629",
    menu: "\u0627\u0644\u0642\u0627\u0626\u0645\u0629",
    volup: `\u0627\u0644\u0635\u0648\u062A ${isolate("+")}`,
    voldn: `\u0627\u0644\u0635\u0648\u062A ${isolate("-")}`,
    mute: "\u0643\u062A\u0645 \u0627\u0644\u0635\u0648\u062A",
    chup: `\u0627\u0644\u0642\u0646\u0627\u0629 ${isolate("+")}`,
    chdn: `\u0627\u0644\u0642\u0646\u0627\u0629 ${isolate("-")}`,
    guide: "\u062F\u0644\u064A\u0644 \u0627\u0644\u0628\u0631\u0627\u0645\u062C",
    dvr: DVR,
    play: "\u062A\u0634\u063A\u064A\u0644",
    exit: "EXIT",
    rew: "\u062A\u0631\u062C\u064A\u0639",
    pause: "\u0625\u064A\u0642\u0627\u0641 \u0645\u0624\u0642\u062A",
    fwd: "\u062A\u0642\u062F\u064A\u0645 \u0633\u0631\u064A\u0639",
    red: "\u0623\u062D\u0645\u0631",
    green: "\u0623\u062E\u0636\u0631",
    yellow: "\u0623\u0635\u0641\u0631",
    blue: "\u0623\u0632\u0631\u0642",
    a: "A",
    b: "B",
    c: "C",
    num0: "0",
    num1: "1",
    num2: "2",
    num3: "3",
    num4: "4",
    num5: "5",
    num6: "6",
    num7: "7",
    num8: "8",
    num9: "9",
    numdash: "-",
    numenter: "\u0625\u062F\u062E\u0627\u0644"
  }
};
registerRemoteCardTranslation("ar", REMOTE_CARD_STRINGS_AR);

// remote-card/src/remote-card-translations/en-gb.ts
registerRemoteCardTranslation("en-gb", {
  card: {
    favoritesTab: "Favourites",
    noFavorites: "No favourites available"
  },
  sidebar: {
    pullHandle: "Open favourites and macros",
    colorButtons: "Colour buttons"
  },
  editor: {
    fieldLabels: {
      use_background_override: "Customise background colour",
      background_override: "Select background colour"
    },
    favorites: "Favourites",
    macrosFavoritesAsRows: "Macros/Favourites as rows"
  },
  groups: {
    macro_favorites: "Macros/Favourites",
    favorites_row: "Favourites row",
    colors: "Colour buttons"
  }
});

// remote-card/src/remote-card-translations/de.ts
var REMOTE_CARD_STRINGS_DE = {
  card: {
    selectEntityError: "W\xE4hle eine Sofabaton-Fernsteuerungsentit\xE4t aus",
    remoteUnavailable: "Die Fernsteuerung ist nicht verf\xFCgbar (m\xF6glicherweise ist die Sofabaton-App verbunden).",
    noActivitiesWarning: "Keine Aktivit\xE4ten in den Attributen der Fernsteuerung gefunden.",
    noMacros: "Keine Makros verf\xFCgbar",
    noFavorites: "Keine Favoriten verf\xFCgbar",
    noCommands: "Keine Befehle verf\xFCgbar",
    macrosTab: "Makros",
    favoritesTab: "Favoriten",
    commandsTab: "Befehle",
    powerButton: "Ein-/Ausschalten",
    activitySelectLabel: "Aktivit\xE4t",
    deviceSelectLabel: "Ger\xE4t",
    selectDevice: "Ger\xE4t ausw\xE4hlen",
    allDevicesLayout: "Standard-Ger\xE4telayout",
    filterCommands: "Befehle filtern",
    switchToDeviceMode: "In den Ger\xE4temodus wechseln",
    switchToActivityMode: "In den Aktivit\xE4tsmodus wechseln",
    deviceKeymapMissing: "Die Befehle dieses Ger\xE4ts sind noch nicht im Cache. Aktualisiere das Ger\xE4t im Hub-Tab der Sofabaton-Steuerzentrale und lade danach das Dashboard neu.",
    deviceKeymapError: "Die Befehle dieses Ger\xE4ts konnten nicht geladen werden.",
    deviceKeymapMissingServer: "Dieses Ger\xE4t ist nicht im Katalog des Hubs. Aktualisiere den Hub in der Sofabaton-Steuerzentrale und lade diese Seite dann neu.",
    serverReadFailed: "Die Hub-Daten konnten nicht vom Server geladen werden. Pr\xFCfe die Verbindung und versuche es erneut.",
    controlRefused: "Der Befehl konnte nicht ausgef\xFChrt werden. Versuche es erneut.",
    poweredOff: "Ausgeschaltet",
    defaultLayout: "Standard-Aktivit\xE4tslayout",
    activityFallback: (id) => `Aktivit\xE4t ${id}`,
    deviceFallback: (id) => `Ger\xE4t ${id}`,
    pickerName: "Virtuelle Sofabaton-Fernbedienung",
    pickerDescription: "Eine konfigurierbare Fernbedienung f\xFCr die Sofabaton-X1-, X1S- und X2-Integration."
  },
  sidebar: {
    title: "Virtuelle Fernbedienung",
    controlPanel: "Steuerzentrale",
    hubMenu: "Hub w\xE4hlen",
    back: "Zur\xFCck",
    hubReachable: "Erreichbar",
    linkMissing: (name) => `Der verlinkte Hub wurde nicht gefunden. ${name} wird angezeigt.`,
    hubUnreachable: "Nicht erreichbar",
    noHubs: "Es ist noch kein Sofabaton-Hub eingerichtet.",
    hubUnavailable: "Hub nicht verf\xFCgbar",
    remoteUnavailable: "Die Fernsteuerung f\xFCr diesen Hub ist nicht verf\xFCgbar.",
    controlPanelLoadFailed: "Die Steuerzentrale konnte nicht geladen werden. Lade die Seite neu, um es erneut zu versuchen.",
    activities: "Aktivit\xE4ten",
    devices: "Ger\xE4te",
    allOff: "Alles aus",
    off: "Aus",
    modeToggle: "Zwischen Aktivit\xE4ten und Ger\xE4ten wechseln",
    numberPad: "Ziffernblock",
    touchpad: "Touchpad",
    touchpadKeyboard: "Mit den Pfeiltasten navigieren, mit der Eingabetaste best\xE4tigen",
    touchpadHelp: "Touchpad: wischen zum Bewegen, tippen f\xFCr OK",
    options: "Optionen der Fernbedienung",
    navigation: "Navigation",
    directionPad: "Steuerkreuz",
    showOnRemote: "Auf der Fernbedienung zeigen",
    abcButtons: "Tasten A, B und C",
    dvrExitButtons: "Tasten DVR und EXIT",
    colorButtons: "Farbtasten",
    pullHandle: "Favoriten und Makros \xF6ffnen",
    pullHandleCommands: "Befehle \xF6ffnen",
    close: "Schlie\xDFen",
    pinToDock: (name) => `${name} an das Dock anheften`,
    pinnedToDock: (name) => `${name}, an das Dock angeheftet`,
    dockShortcut: "Dock-Verkn\xFCpfung",
    dockSwap: "Seite wechseln",
    dockOnLeft: "Auf der linken Seite",
    dockOnRight: "Auf der rechten Seite",
    unpin: "L\xF6sen",
    dockFull: "Das Dock ist voll",
    dockIcon: "Symbol",
    starting: "Wird gestartet",
    poweringOff: "Wird ausgeschaltet",
    working: "Wird ausgef\xFChrt",
    appConnected: "Die Sofabaton-App ist verbunden",
    operations: {
      backup_restore: "Backup wird wiederhergestellt",
      cache_refresh: "Hub-Cache wird aktualisiert",
      entity_sync: "Wird mit dem Hub synchronisiert",
      backup_export: "Backup wird erstellt",
      wifi_deploy: "Wifi Commands werden synchronisiert"
    }
  },
  assist: {
    label: "Tastendr\xFCcke erfassen",
    waiting: "Warten auf Tastendruck",
    exitEditMode: "Bearbeitungsmodus verlassen, um zu beginnen",
    captured: (label) => `Erfasst: ${label}`,
    notCaptured: "Nicht erfasst.",
    working: "Wird ausgef\xFChrt\u2026",
    triggersReady: "Ausl\xF6ser einsatzbereit",
    createTriggers: "MQTT-Discovery-Ausl\xF6ser erstellen",
    startCapturing: "Befehlserfassung starten",
    deviceDetectedTitle: "Sofabaton-MQTT-Ger\xE4t erkannt.",
    close: "Schlie\xDFen",
    alsoActivityTriggers: "Zus\xE4tzlich Ausl\xF6ser f\xFCr Aktivit\xE4tswechsel erstellen.",
    seeDocs: "Dokumentation zu dieser Funktion anzeigen.",
    dontShowAgain: "F\xFCr dieses Ger\xE4t w\xE4hrend dieser Sitzung nicht erneut anzeigen.",
    detectedDevice: (name) => `MQTT-Ger\xE4t erkannt: ${name}.`,
    lastCommand: (name) => `Letzter Befehl: ${name}.`,
    existingTriggers: "Vorhandene MQTT-Automatisierungsausl\xF6ser wurden gefunden.",
    noMqttCommands: "Noch keine MQTT-Befehle erkannt",
    deviceFallback: (id) => `Ger\xE4t ${id}`,
    unknownDevice: "Unbekanntes Ger\xE4t",
    commandFallback: (id) => `Befehl ${id}`,
    createdTriggers: (count, deviceLabel) => `${count} MQTT-Discovery-Ausl\xF6ser f\xFCr ${deviceLabel} ${count === 1 ? "wurde" : "wurden"} erstellt`,
    createdActivityTriggers: (count) => `${count} Aktivit\xE4tsausl\xF6ser f\xFCr X2 \u2192 Activities ${count === 1 ? "wurde" : "wurden"} erstellt`,
    plusActivityTriggers: (count) => `; zus\xE4tzlich ${count === 1 ? "wurde" : "wurden"} ${count} Aktivit\xE4tsausl\xF6ser erstellt`,
    allTriggersExist: (deviceLabel) => `Alle MQTT-Discovery-Ausl\xF6ser f\xFCr ${deviceLabel} sind bereits vorhanden`,
    buttonFallback: "Taste",
    activityFallbackLabel: "Aktivit\xE4t",
    unknown: "Unbekannt",
    automationAssistName: "Automatisierungsassistent",
    notification: {
      title: "\u{1F6E0}\uFE0F Automatisierungsassistent",
      eventButton: (label) => `Taste: ${label}`,
      eventCommand: (label) => `Befehl: ${label}`,
      eventActivity: (label) => `Aktivit\xE4tswechsel: ${label}`,
      eventOther: (label) => `Ereignis: ${label}`,
      header: (activityName, eventLabel) => `**Aktivit\xE4t: ${activityName} | ${eventLabel}**`,
      headerDevice: (deviceName, eventLabel) => `**Ger\xE4t: ${deviceName} | ${eventLabel}**`,
      lovelaceHeading: "\u{1F4CB} **Lovelace-Schaltfl\xE4chencode**",
      lovelaceCopy: "*In das Dashboard-YAML kopieren:*",
      serviceHeading: "\u2699\uFE0F **Dienstaufruf (Automatisierung)**",
      serviceCopy: "*In Skripten oder Automatisierungen verwenden:*"
    }
  },
  editor: {
    fieldLabels: {
      entity: "Sofabaton-Fernsteuerungsentit\xE4t ausw\xE4hlen",
      theme: "Theme auf die Karte anwenden",
      use_background_override: "Hintergrundfarbe anpassen",
      background_override: "Hintergrundfarbe ausw\xE4hlen",
      max_width: "Maximale Kartenbreite (px)",
      key_style: "Tastenstil"
    },
    generalOptionsTitle: "Allgemeine Optionen",
    keyCapture: "Tastendr\xFCcke erfassen",
    keyCaptureDescription: "Sende Tastendr\xFCcke an den Hub, um sofort einsatzbereites YAML f\xFCr Dashboard-Schaltfl\xE4chen und Automatisierungen zu erzeugen.",
    keyCaptureLearnMore: "Mehr \xFCber die Tastenerfassung erfahren",
    keyCaptureDocsAria: "Dokumentation zur Tastenerfassung",
    stylingOptions: "Stiloptionen",
    keyStyleFlat: "Flach (wie der Kartenhintergrund)",
    keyStyleTinted: "Get\xF6nt (Tasten heben sich vom Hintergrund ab)",
    keyStyleElevated: "Erh\xF6ht (get\xF6nt mit Schatten)",
    keyStyleGlossy: "Gl\xE4nzend (gl\xE4nzende, gew\xF6lbte Tasten)",
    tintedPanels: "Get\xF6nte Panels",
    tintedPanelsDescription: "Zeigt hinter jeder Tastengruppe einen get\xF6nten Hintergrund an.",
    layoutOptions: "Layoutoptionen",
    layoutSelectLabel: "Layout",
    defaultLayoutOption: "Standard-Aktivit\xE4tslayout",
    allDevicesOption: "Standard-Ger\xE4telayout",
    commands: "Befehle",
    power: "Ein-/Aus-Taste",
    modeToggle: "Modusschalter",
    deviceModeDescription: "Steuere ein einzelnes, im Hub eingerichtetes Ger\xE4t mit dessen Tastenbelegungen und vollst\xE4ndiger Befehlsliste.",
    longPress: "Wiederholen beim Gedr\xFCckthalten aktivieren",
    longPressDescription: "Halte eine ausgew\xE4hlte Taste gedr\xFCckt, um ihren Befehl wiederholt zu senden \u2013 wie bei der physischen Fernbedienung.",
    longPressButtons: "Tasten",
    enableDeviceMode: "Ger\xE4temodus aktivieren",
    initialView: "Anfangsansicht",
    initialViewHelper: "Was die Karte beim \xD6ffnen anzeigt",
    openOnCurrentActivity: "Aktuelle Aktivit\xE4t",
    macrosFavoritesAsRows: "Makros/Favoriten als Zeilen",
    commandsAsRows: "Befehle als Zeilen",
    favoriteDeviceNames: "Ger\xE4tenamen anzeigen",
    rowOptions: (groupLabel2) => `Optionen f\xFCr ${groupLabel2}`,
    visibleRows: "Sichtbare Zeilen",
    moveGroupUp: (groupLabel2) => `${groupLabel2} nach oben verschieben`,
    moveGroupDown: (groupLabel2) => `${groupLabel2} nach unten verschieben`,
    fewerVisibleRows: "Weniger sichtbare Zeilen",
    moreVisibleRows: "Mehr sichtbare Zeilen",
    reorderGroupHandle: (groupLabel2) => `${groupLabel2} verschieben (Pfeiltasten)`,
    macros: "Makros",
    favorites: "Favoriten",
    volume: "Lautst\xE4rke",
    channel: "Kanal",
    mediaControls: "Wiedergabe",
    dvr: "DVR",
    numpad: "Ziffernblock",
    touchpad: "Touchpad",
    resetDefaultLayout: "Layout zur\xFCcksetzen",
    shortcutSlotLeft: "Linke Verkn\xFCpfung",
    shortcutSlotMiddle: "Mittlere Verkn\xFCpfung",
    shortcutSlotRight: "Rechte Verkn\xFCpfung",
    shortcutIcon: "Symbol",
    shortcutCommand: "Befehl",
    shortcutReset: "Zur\xFCcksetzen",
    shortcutCommandMissing: (id) => `Befehl ${id} (fehlt)`,
    shortcutsCommandsLoading: "Befehle werden geladen\u2026",
    shortcutsCommandsUnavailable: "Die Befehle dieses Ger\xE4ts sind noch nicht im Cache. Aktualisiere das Ger\xE4t im Hub-Tab der Sofabaton-Steuerzentrale und lade danach das Dashboard neu.",
    shortcutsCommandsError: "Die Befehle dieses Ger\xE4ts konnten nicht geladen werden. Lade das Dashboard neu und versuche es erneut.",
    noteDefaultLayout: "F\xFCr Aktivit\xE4ten ohne eigenes Layout",
    noteDeviceDefaultLayout: "F\xFCr Ger\xE4te ohne eigenes Layout",
    noteCustomActivityLayout: "Benutzerdefiniertes Aktivit\xE4tslayout aktiv",
    noteCustomDeviceLayout: "Benutzerdefiniertes Ger\xE4telayout aktiv",
    noteUsingActivityDefault: "Standard-Aktivit\xE4tslayout aktiv",
    noteUsingDeviceDefault: "Standard-Ger\xE4telayout aktiv"
  },
  groups: {
    activity: "Aktivit\xE4t/Ger\xE4t",
    macro_favorites: "Makros/Favoriten",
    macros_row: "Makrozeile",
    favorites_row: "Favoritenzeile",
    dpad: "Steuerkreuz",
    nav: "Zur\xFCck/Home/Men\xFC",
    mid: "Lautst\xE4rke/Kanal",
    media: "Wiedergabe",
    colors: "Farbtasten",
    abc: "A/B/C",
    shortcuts: "Verkn\xFCpfungen"
  },
  keys: {
    up: "Nach oben",
    down: "Nach unten",
    left: "Nach links",
    right: "Nach rechts",
    ok: "OK",
    back: "Zur\xFCck",
    home: "Home",
    menu: "Men\xFC",
    volup: "Lautst\xE4rke +",
    voldn: "Lautst\xE4rke -",
    mute: "Stumm",
    chup: "Kanal +",
    chdn: "Kanal -",
    guide: "Guide",
    dvr: "DVR",
    play: "Wiedergabe",
    exit: "EXIT",
    rew: "Zur\xFCckspulen",
    pause: "Pause",
    fwd: "Vorspulen",
    red: "Rot",
    green: "Gr\xFCn",
    yellow: "Gelb",
    blue: "Blau",
    a: "A",
    b: "B",
    c: "C",
    num0: "0",
    num1: "1",
    num2: "2",
    num3: "3",
    num4: "4",
    num5: "5",
    num6: "6",
    num7: "7",
    num8: "8",
    num9: "9",
    numdash: "-",
    numenter: "Enter"
  }
};
registerRemoteCardTranslation("de", REMOTE_CARD_STRINGS_DE);

// remote-card/src/remote-card-translations/es.ts
var plural = (count, singular, pluralForm = `${singular}s`) => count === 1 ? singular : pluralForm;
var REMOTE_CARD_STRINGS_ES = {
  card: {
    selectEntityError: "Selecciona una entidad de mando a distancia Sofabaton",
    remoteUnavailable: "El mando a distancia no est\xE1 disponible (posiblemente porque la aplicaci\xF3n Sofabaton est\xE1 conectada).",
    noActivitiesWarning: "No se encontraron actividades en los atributos del mando a distancia.",
    noMacros: "No hay macros disponibles",
    noFavorites: "No hay favoritos disponibles",
    noCommands: "No hay comandos disponibles",
    macrosTab: "Macros",
    favoritesTab: "Favoritos",
    commandsTab: "Comandos",
    powerButton: "Alternar encendido/apagado",
    activitySelectLabel: "Actividad",
    deviceSelectLabel: "Dispositivo",
    selectDevice: "Seleccionar dispositivo",
    allDevicesLayout: "Dise\xF1o predeterminado de dispositivos",
    filterCommands: "Filtrar comandos",
    switchToDeviceMode: "Cambiar al modo de dispositivo",
    switchToActivityMode: "Cambiar al modo de actividad",
    deviceKeymapMissing: "Los comandos de este dispositivo a\xFAn no est\xE1n en cach\xE9. Actualiza el dispositivo en la pesta\xF1a Hub del Panel de control Sofabaton y vuelve a cargar el panel de Home Assistant.",
    deviceKeymapError: "No se pudieron cargar los comandos de este dispositivo.",
    deviceKeymapMissingServer: "Este dispositivo no est\xE1 en el cat\xE1logo del hub. Actualiza el hub en el panel de control de Sofabaton y vuelve a cargar esta p\xE1gina.",
    serverReadFailed: "No se pudieron cargar los datos del hub desde el servidor. Comprueba la conexi\xF3n y vuelve a intentarlo.",
    controlRefused: "No se pudo completar el comando. Vuelve a intentarlo.",
    poweredOff: "Apagado",
    defaultLayout: "Dise\xF1o predeterminado de actividades",
    activityFallback: (id) => `Actividad ${id}`,
    deviceFallback: (id) => `Dispositivo ${id}`,
    pickerName: "Mando a distancia virtual Sofabaton",
    pickerDescription: "Un mando a distancia configurable para la integraci\xF3n Sofabaton X1, X1S y X2."
  },
  sidebar: {
    title: "Mando virtual",
    controlPanel: "Panel de control",
    hubMenu: "Elegir un hub",
    back: "Atr\xE1s",
    hubReachable: "Accesible",
    linkMissing: (name) => `No se ha encontrado el hub del enlace. Se muestra ${name}.`,
    hubUnreachable: "Inaccesible",
    noHubs: "Todav\xEDa no hay ning\xFAn hub Sofabaton configurado.",
    hubUnavailable: "Hub no disponible",
    remoteUnavailable: "El mando a distancia de este hub no est\xE1 disponible.",
    controlPanelLoadFailed: "No se pudo cargar el panel de control. Recarga la p\xE1gina para volver a intentarlo.",
    activities: "Actividades",
    devices: "Dispositivos",
    allOff: "Apagar todo",
    off: "Apagado",
    modeToggle: "Cambiar entre actividades y dispositivos",
    numberPad: "Teclado num\xE9rico",
    touchpad: "Panel t\xE1ctil",
    touchpadKeyboard: "Usa las flechas para moverte y pulsa Intro para aceptar",
    touchpadHelp: "Panel t\xE1ctil: desliza para moverte, toca para OK",
    options: "Opciones del mando",
    navigation: "Navegaci\xF3n",
    directionPad: "Control direccional",
    showOnRemote: "Mostrar en el mando",
    abcButtons: "Botones A, B y C",
    dvrExitButtons: "Botones DVR y EXIT",
    colorButtons: "Botones de colores",
    pullHandle: "Abrir favoritos y macros",
    pullHandleCommands: "Abrir comandos",
    close: "Cerrar",
    pinToDock: (name) => `Fijar ${name} en el dock`,
    pinnedToDock: (name) => `${name}, fijado en el dock`,
    dockShortcut: "Acceso directo del dock",
    dockSwap: "Cambiar de lado",
    dockOnLeft: "A la izquierda",
    dockOnRight: "A la derecha",
    unpin: "Dejar de fijar",
    dockFull: "El dock est\xE1 lleno",
    dockIcon: "Icono",
    starting: "Iniciando",
    poweringOff: "Apagando",
    working: "Procesando",
    appConnected: "La aplicaci\xF3n Sofabaton est\xE1 conectada",
    operations: {
      backup_restore: "Restaurando copia de seguridad",
      cache_refresh: "Actualizando la cach\xE9 del hub",
      entity_sync: "Sincronizando con el hub",
      backup_export: "Creando copia de seguridad",
      wifi_deploy: "Sincronizando Wifi Commands"
    }
  },
  assist: {
    label: "Captura de botones",
    waiting: "Esperando a que se pulse un bot\xF3n",
    exitEditMode: "Sal del modo de edici\xF3n para comenzar",
    captured: (label) => `Capturado: ${label}`,
    notCaptured: "Sin capturar.",
    working: "Procesando\u2026",
    triggersReady: "Desencadenantes listos para usar",
    createTriggers: "Crear desencadenantes de MQTT Discovery",
    startCapturing: "Iniciar la captura de comandos",
    deviceDetectedTitle: "Se ha detectado un dispositivo MQTT de Sofabaton.",
    close: "Cerrar",
    alsoActivityTriggers: "Crear tambi\xE9n desencadenantes para los cambios de actividad.",
    seeDocs: "Consulta la documentaci\xF3n de esta funci\xF3n.",
    dontShowAgain: "No volver a mostrar este mensaje para este dispositivo durante esta sesi\xF3n.",
    detectedDevice: (name) => `Dispositivo MQTT detectado: ${name}.`,
    lastCommand: (name) => `\xDAltimo comando: ${name}.`,
    existingTriggers: "Se encontraron desencadenantes existentes de automatizaci\xF3n MQTT.",
    noMqttCommands: "A\xFAn no se han detectado comandos MQTT",
    deviceFallback: (id) => `Dispositivo ${id}`,
    unknownDevice: "Dispositivo desconocido",
    commandFallback: (id) => `Comando ${id}`,
    createdTriggers: (count, deviceLabel) => `${count} ${plural(count, "desencadenante")} de MQTT Discovery ${plural(count, "creado")} para ${deviceLabel}`,
    createdActivityTriggers: (count) => `${count} ${plural(count, "desencadenante")} de actividad ${plural(count, "creado")} para X2 \u2192 Activities`,
    plusActivityTriggers: (count) => `; adem\xE1s, ${count} ${plural(count, "desencadenante")} de actividad ${plural(count, "creado")}`,
    allTriggersExist: (deviceLabel) => `Ya existen todos los desencadenantes de MQTT Discovery para ${deviceLabel}`,
    buttonFallback: "Bot\xF3n",
    activityFallbackLabel: "Actividad",
    unknown: "Desconocido",
    automationAssistName: "Asistente de automatizaci\xF3n",
    notification: {
      title: "\u{1F6E0}\uFE0F Asistente de automatizaci\xF3n",
      eventButton: (label) => `Bot\xF3n: ${label}`,
      eventCommand: (label) => `Comando: ${label}`,
      eventActivity: (label) => `Cambio de actividad: ${label}`,
      eventOther: (label) => `Evento: ${label}`,
      header: (activityName, eventLabel) => `**Actividad: ${activityName} | ${eventLabel}**`,
      headerDevice: (deviceName, eventLabel) => `**Dispositivo: ${deviceName} | ${eventLabel}**`,
      lovelaceHeading: "\u{1F4CB} **C\xF3digo de bot\xF3n Lovelace**",
      lovelaceCopy: "*Copia esto en el YAML de tu panel:*",
      serviceHeading: "\u2699\uFE0F **Llamada de servicio (automatizaci\xF3n)**",
      serviceCopy: "*Usa esto en tus scripts o automatizaciones:*"
    }
  },
  editor: {
    fieldLabels: {
      entity: "Seleccionar una entidad de mando a distancia Sofabaton",
      theme: "Aplicar un tema a la tarjeta",
      use_background_override: "Personalizar el color de fondo",
      background_override: "Seleccionar el color de fondo",
      max_width: "Ancho m\xE1ximo de la tarjeta (px)",
      key_style: "Estilo de los botones"
    },
    generalOptionsTitle: "Opciones generales",
    keyCapture: "Captura de botones",
    keyCaptureDescription: "Env\xEDa pulsaciones de botones al hub para generar YAML listo para usar en botones del panel y automatizaciones.",
    keyCaptureLearnMore: "M\xE1s informaci\xF3n sobre la captura de botones",
    keyCaptureDocsAria: "Documentaci\xF3n sobre la captura de botones",
    stylingOptions: "Opciones de estilo",
    keyStyleFlat: "Plano (igual que el fondo de la tarjeta)",
    keyStyleTinted: "Tintado (los botones destacan sobre el fondo)",
    keyStyleElevated: "Elevado (tintado con sombra)",
    keyStyleGlossy: "Brillante (botones curvos y brillantes)",
    tintedPanels: "Paneles tintados",
    tintedPanelsDescription: "Muestra un fondo tintado detr\xE1s de cada grupo de botones.",
    layoutOptions: "Opciones de dise\xF1o",
    layoutSelectLabel: "Dise\xF1o",
    defaultLayoutOption: "Dise\xF1o predeterminado de actividades",
    allDevicesOption: "Dise\xF1o predeterminado de dispositivos",
    commands: "Comandos",
    power: "Bot\xF3n de encendido/apagado",
    modeToggle: "Bot\xF3n de modo",
    deviceModeDescription: "Controla un \xFAnico dispositivo configurado en el hub mediante sus asignaciones de botones y su lista completa de comandos.",
    longPress: "Activar la repetici\xF3n al mantener pulsado un bot\xF3n",
    longPressDescription: "Mant\xE9n pulsado un bot\xF3n seleccionado para enviar su comando repetidamente, como en el mando a distancia f\xEDsico.",
    longPressButtons: "Botones",
    enableDeviceMode: "Activar el modo de dispositivo",
    initialView: "Vista inicial",
    initialViewHelper: "Lo que muestra la tarjeta al abrirse",
    openOnCurrentActivity: "Actividad actual",
    macrosFavoritesAsRows: "Macros/favoritos como filas",
    commandsAsRows: "Comandos como filas",
    favoriteDeviceNames: "Mostrar nombres de dispositivos",
    rowOptions: (groupLabel2) => `Opciones de ${groupLabel2}`,
    visibleRows: "Filas visibles",
    moveGroupUp: (groupLabel2) => `Mover ${groupLabel2} hacia arriba`,
    moveGroupDown: (groupLabel2) => `Mover ${groupLabel2} hacia abajo`,
    fewerVisibleRows: "Menos filas visibles",
    moreVisibleRows: "M\xE1s filas visibles",
    reorderGroupHandle: (groupLabel2) => `Reordenar ${groupLabel2} (teclas de flecha)`,
    macros: "Macros",
    favorites: "Favoritos",
    volume: "Volumen",
    channel: "Canal",
    mediaControls: "Reproducci\xF3n",
    dvr: "DVR",
    numpad: "Teclado num\xE9rico",
    touchpad: "Panel t\xE1ctil",
    resetDefaultLayout: "Restablecer dise\xF1o",
    shortcutSlotLeft: "Acceso directo izquierdo",
    shortcutSlotMiddle: "Acceso directo central",
    shortcutSlotRight: "Acceso directo derecho",
    shortcutIcon: "Icono",
    shortcutCommand: "Comando",
    shortcutReset: "Restablecer",
    shortcutCommandMissing: (id) => `Comando ${id} (no encontrado)`,
    shortcutsCommandsLoading: "Cargando comandos\u2026",
    shortcutsCommandsUnavailable: "Los comandos de este dispositivo a\xFAn no est\xE1n en cach\xE9. Actualiza el dispositivo en la pesta\xF1a Hub del Panel de control Sofabaton y vuelve a cargar el panel de Home Assistant.",
    shortcutsCommandsError: "No se pudieron cargar los comandos de este dispositivo. Vuelve a cargar el panel de Home Assistant e int\xE9ntalo de nuevo.",
    noteDefaultLayout: "Se usa para actividades sin un dise\xF1o propio",
    noteDeviceDefaultLayout: "Se usa para dispositivos sin un dise\xF1o propio",
    noteCustomActivityLayout: "Se est\xE1 usando un dise\xF1o de actividad personalizado",
    noteCustomDeviceLayout: "Se est\xE1 usando un dise\xF1o de dispositivo personalizado",
    noteUsingActivityDefault: "Se est\xE1 usando el dise\xF1o predeterminado de actividades",
    noteUsingDeviceDefault: "Se est\xE1 usando el dise\xF1o predeterminado de dispositivos"
  },
  groups: {
    activity: "Actividad/dispositivo",
    macro_favorites: "Macros/favoritos",
    macros_row: "Fila de macros",
    favorites_row: "Fila de favoritos",
    dpad: "Control direccional",
    nav: "Atr\xE1s/Inicio/Men\xFA",
    mid: "Volumen/Canal",
    media: "Reproducci\xF3n",
    colors: "Botones de colores",
    abc: "A/B/C",
    shortcuts: "Accesos directos"
  },
  keys: {
    up: "Arriba",
    down: "Abajo",
    left: "Izquierda",
    right: "Derecha",
    ok: "OK",
    back: "Atr\xE1s",
    home: "Inicio",
    menu: "Men\xFA",
    volup: "Volumen +",
    voldn: "Volumen -",
    mute: "Silencio",
    chup: "Canal +",
    chdn: "Canal -",
    guide: "Gu\xEDa",
    dvr: "DVR",
    play: "Reproducir",
    exit: "EXIT",
    rew: "Retroceder",
    pause: "Pausa",
    fwd: "Avance r\xE1pido",
    red: "Rojo",
    green: "Verde",
    yellow: "Amarillo",
    blue: "Azul",
    a: "A",
    b: "B",
    c: "C",
    num0: "0",
    num1: "1",
    num2: "2",
    num3: "3",
    num4: "4",
    num5: "5",
    num6: "6",
    num7: "7",
    num8: "8",
    num9: "9",
    numdash: "-",
    numenter: "Intro"
  }
};
registerRemoteCardTranslation("es", REMOTE_CARD_STRINGS_ES);

// remote-card/src/remote-card-translations/fr.ts
var plural2 = (count, singular, pluralForm = `${singular}s`) => count > 1 ? pluralForm : singular;
var REMOTE_CARD_STRINGS_FR = {
  card: {
    selectEntityError: "S\xE9lectionnez une entit\xE9 de t\xE9l\xE9commande Sofabaton",
    remoteUnavailable: "La t\xE9l\xE9commande n\u2019est pas disponible (peut-\xEAtre parce que l\u2019application Sofabaton est connect\xE9e).",
    noActivitiesWarning: "Aucune activit\xE9 trouv\xE9e dans les attributs de la t\xE9l\xE9commande.",
    noMacros: "Aucune macro disponible",
    noFavorites: "Aucun favori disponible",
    noCommands: "Aucune commande disponible",
    macrosTab: "Macros",
    favoritesTab: "Favoris",
    commandsTab: "Commandes",
    powerButton: "Basculer marche/arr\xEAt",
    activitySelectLabel: "Activit\xE9",
    deviceSelectLabel: "Appareil",
    selectDevice: "S\xE9lectionner un appareil",
    allDevicesLayout: "Disposition par d\xE9faut des appareils",
    filterCommands: "Filtrer les commandes",
    switchToDeviceMode: "Passer en mode appareil",
    switchToActivityMode: "Passer en mode activit\xE9",
    deviceKeymapMissing: "Les commandes de cet appareil ne sont pas encore en cache. Actualisez l\u2019appareil dans l\u2019onglet Hub du Panneau de contr\xF4le Sofabaton, puis rechargez le tableau de bord.",
    deviceKeymapError: "Impossible de charger les commandes de cet appareil.",
    deviceKeymapMissingServer: "Cet appareil ne figure pas dans le catalogue du hub. Actualisez le hub dans le panneau de contr\xF4le Sofabaton, puis rechargez cette page.",
    serverReadFailed: "Impossible de charger les donn\xE9es du hub depuis le serveur. V\xE9rifiez la connexion, puis r\xE9essayez.",
    controlRefused: "La commande n\u2019a pas pu \xEAtre ex\xE9cut\xE9e. R\xE9essayez.",
    poweredOff: "\xC9teinte",
    defaultLayout: "Disposition par d\xE9faut des activit\xE9s",
    activityFallback: (id) => `Activit\xE9 ${id}`,
    deviceFallback: (id) => `Appareil ${id}`,
    pickerName: "T\xE9l\xE9commande virtuelle Sofabaton",
    pickerDescription: "Une t\xE9l\xE9commande configurable pour l\u2019int\xE9gration Sofabaton X1, X1S et X2."
  },
  sidebar: {
    title: "T\xE9l\xE9commande virtuelle",
    controlPanel: "Panneau de contr\xF4le",
    hubMenu: "Choisir un hub",
    back: "Retour",
    hubReachable: "Joignable",
    linkMissing: (name) => `Le hub indiqu\xE9 dans le lien est introuvable. Le hub affich\xE9 est ${name}.`,
    hubUnreachable: "Injoignable",
    noHubs: "Aucun hub Sofabaton n\u2019est encore configur\xE9.",
    hubUnavailable: "Hub indisponible",
    remoteUnavailable: "La t\xE9l\xE9commande de ce hub est indisponible.",
    controlPanelLoadFailed: "Impossible de charger le panneau de contr\xF4le. Rechargez la page pour r\xE9essayer.",
    activities: "Activit\xE9s",
    devices: "Appareils",
    allOff: "Tout \xE9teindre",
    off: "\xC9teint",
    modeToggle: "Basculer entre activit\xE9s et appareils",
    numberPad: "Pav\xE9 num\xE9rique",
    touchpad: "Pav\xE9 tactile",
    touchpadKeyboard: "Utilisez les fl\xE8ches pour naviguer et la touche Entr\xE9e pour valider",
    touchpadHelp: "Pav\xE9 tactile\xA0: balayez pour vous d\xE9placer, touchez pour OK",
    options: "Options de la t\xE9l\xE9commande",
    navigation: "Navigation",
    directionPad: "Pav\xE9 directionnel",
    showOnRemote: "Afficher sur la t\xE9l\xE9commande",
    abcButtons: "Touches A, B et C",
    dvrExitButtons: "Touches DVR et EXIT",
    colorButtons: "Touches de couleur",
    pullHandle: "Ouvrir les favoris et les macros",
    pullHandleCommands: "Ouvrir les commandes",
    close: "Fermer",
    pinToDock: (name) => `\xC9pingler ${name} au dock`,
    pinnedToDock: (name) => `${name}, \xE9pingl\xE9 au dock`,
    dockShortcut: "Raccourci du dock",
    dockSwap: "Changer de c\xF4t\xE9",
    dockOnLeft: "\xC0 gauche",
    dockOnRight: "\xC0 droite",
    unpin: "D\xE9s\xE9pingler",
    dockFull: "Le dock est plein",
    dockIcon: "Ic\xF4ne",
    starting: "D\xE9marrage",
    poweringOff: "Extinction",
    working: "Traitement en cours",
    appConnected: "L\u2019application Sofabaton est connect\xE9e",
    operations: {
      backup_restore: "Restauration de la sauvegarde",
      cache_refresh: "Actualisation du cache du hub",
      entity_sync: "Synchronisation avec le hub",
      backup_export: "Cr\xE9ation de la sauvegarde",
      wifi_deploy: "Synchronisation de Wifi Commands"
    }
  },
  assist: {
    label: "Capture de touches",
    waiting: "En attente d\u2019une pression sur une touche",
    exitEditMode: "Quittez le mode d\u2019\xE9dition pour commencer",
    captured: (label) => `Capture\xA0: ${label}`,
    notCaptured: "Aucune capture.",
    working: "Traitement en cours\u2026",
    triggersReady: "D\xE9clencheurs pr\xEAts \xE0 l\u2019emploi",
    createTriggers: "Cr\xE9er les d\xE9clencheurs MQTT Discovery",
    startCapturing: "Commencer la capture des commandes",
    deviceDetectedTitle: "Appareil MQTT Sofabaton d\xE9tect\xE9.",
    close: "Fermer",
    alsoActivityTriggers: "Cr\xE9er \xE9galement des d\xE9clencheurs pour les changements d\u2019activit\xE9.",
    seeDocs: "Consultez la documentation de cette fonctionnalit\xE9.",
    dontShowAgain: "Ne plus afficher ce message pour cet appareil pendant cette session.",
    detectedDevice: (name) => `Appareil MQTT d\xE9tect\xE9\xA0: ${name}.`,
    lastCommand: (name) => `Derni\xE8re commande\xA0: ${name}.`,
    existingTriggers: "Des d\xE9clencheurs d\u2019automatisation MQTT existants ont \xE9t\xE9 trouv\xE9s.",
    noMqttCommands: "Aucune commande MQTT d\xE9couverte pour le moment",
    deviceFallback: (id) => `Appareil ${id}`,
    unknownDevice: "Appareil inconnu",
    commandFallback: (id) => `Commande ${id}`,
    createdTriggers: (count, deviceLabel) => `${count} ${plural2(count, "d\xE9clencheur")} MQTT Discovery ${plural2(count, "cr\xE9\xE9")} pour ${deviceLabel}`,
    createdActivityTriggers: (count) => `${count} ${plural2(count, "d\xE9clencheur")} d\u2019activit\xE9 ${plural2(count, "cr\xE9\xE9")} pour X2 \u2192 Activities`,
    plusActivityTriggers: (count) => `\xA0; ${count} ${plural2(count, "d\xE9clencheur")} d\u2019activit\xE9 \xE9galement ${plural2(count, "cr\xE9\xE9")}`,
    allTriggersExist: (deviceLabel) => `Tous les d\xE9clencheurs MQTT Discovery existent d\xE9j\xE0 pour ${deviceLabel}`,
    buttonFallback: "Touche",
    activityFallbackLabel: "Activit\xE9",
    unknown: "Inconnu",
    automationAssistName: "Assistant d\u2019automatisation",
    notification: {
      title: "\u{1F6E0}\uFE0F Assistant d\u2019automatisation",
      eventButton: (label) => `Touche\xA0: ${label}`,
      eventCommand: (label) => `Commande\xA0: ${label}`,
      eventActivity: (label) => `Changement d\u2019activit\xE9\xA0: ${label}`,
      eventOther: (label) => `\xC9v\xE9nement\xA0: ${label}`,
      header: (activityName, eventLabel) => `**Activit\xE9\xA0: ${activityName} | ${eventLabel}**`,
      headerDevice: (deviceName, eventLabel) => `**Appareil\xA0: ${deviceName} | ${eventLabel}**`,
      lovelaceHeading: "\u{1F4CB} **Code de bouton Lovelace**",
      lovelaceCopy: "*Copiez ceci dans le YAML de votre tableau de bord\xA0:*",
      serviceHeading: "\u2699\uFE0F **Appel de service (automatisation)**",
      serviceCopy: "*Utilisez ceci dans vos scripts ou automatisations\xA0:*"
    }
  },
  editor: {
    fieldLabels: {
      entity: "S\xE9lectionner une entit\xE9 de t\xE9l\xE9commande Sofabaton",
      theme: "Appliquer un th\xE8me \xE0 la carte",
      use_background_override: "Personnaliser la couleur d\u2019arri\xE8re-plan",
      background_override: "S\xE9lectionner la couleur d\u2019arri\xE8re-plan",
      max_width: "Largeur maximale de la carte (px)",
      key_style: "Style des touches"
    },
    generalOptionsTitle: "Options g\xE9n\xE9rales",
    keyCapture: "Capture de touches",
    keyCaptureDescription: "Envoyez les pressions sur les touches au hub afin de g\xE9n\xE9rer du YAML pr\xEAt \xE0 l\u2019emploi pour les boutons du tableau de bord et les automatisations.",
    keyCaptureLearnMore: "En savoir plus sur la capture de touches",
    keyCaptureDocsAria: "Documentation sur la capture de touches",
    stylingOptions: "Options de style",
    keyStyleFlat: "Plat (m\xEAme couleur que la carte)",
    keyStyleTinted: "Teint\xE9 (les touches se d\xE9tachent du fond)",
    keyStyleElevated: "Sur\xE9lev\xE9 (teint\xE9 avec ombre)",
    keyStyleGlossy: "Brillant (touches bomb\xE9es et brillantes)",
    tintedPanels: "Panneaux teint\xE9s",
    tintedPanelsDescription: "Affiche un fond teint\xE9 derri\xE8re chaque groupe de touches.",
    layoutOptions: "Options de disposition",
    layoutSelectLabel: "Disposition",
    defaultLayoutOption: "Disposition par d\xE9faut des activit\xE9s",
    allDevicesOption: "Disposition par d\xE9faut des appareils",
    commands: "Commandes",
    power: "Bouton Marche/Arr\xEAt",
    modeToggle: "Bouton de mode",
    deviceModeDescription: "Contr\xF4lez un seul appareil configur\xE9 sur le hub, avec ses propres attributions de touches et sa liste compl\xE8te de commandes.",
    longPress: "Activer la r\xE9p\xE9tition par appui prolong\xE9",
    longPressDescription: "Maintenez une touche s\xE9lectionn\xE9e pour envoyer sa commande de fa\xE7on r\xE9p\xE9t\xE9e, comme sur la t\xE9l\xE9commande physique.",
    longPressButtons: "Touches",
    enableDeviceMode: "Activer le mode appareil",
    initialView: "Vue initiale",
    initialViewHelper: "Ce que la carte affiche \xE0 l\u2019ouverture",
    openOnCurrentActivity: "Activit\xE9 en cours",
    macrosFavoritesAsRows: "Macros/favoris sous forme de lignes",
    commandsAsRows: "Commandes sous forme de lignes",
    favoriteDeviceNames: "Afficher les noms des appareils",
    rowOptions: (groupLabel2) => `Options de ${groupLabel2}`,
    visibleRows: "Lignes visibles",
    moveGroupUp: (groupLabel2) => `D\xE9placer ${groupLabel2} vers le haut`,
    moveGroupDown: (groupLabel2) => `D\xE9placer ${groupLabel2} vers le bas`,
    fewerVisibleRows: "Moins de lignes visibles",
    moreVisibleRows: "Plus de lignes visibles",
    reorderGroupHandle: (groupLabel2) => `R\xE9ordonner ${groupLabel2} (touches fl\xE9ch\xE9es)`,
    macros: "Macros",
    favorites: "Favoris",
    volume: "Volume",
    channel: "Cha\xEEne",
    mediaControls: "Lecture",
    dvr: "DVR",
    numpad: "Pav\xE9 num\xE9rique",
    touchpad: "Pav\xE9 tactile",
    resetDefaultLayout: "R\xE9initialiser",
    shortcutSlotLeft: "Raccourci gauche",
    shortcutSlotMiddle: "Raccourci central",
    shortcutSlotRight: "Raccourci droit",
    shortcutIcon: "Ic\xF4ne",
    shortcutCommand: "Commande",
    shortcutReset: "R\xE9initialiser",
    shortcutCommandMissing: (id) => `Commande ${id} (manquante)`,
    shortcutsCommandsLoading: "Chargement des commandes\u2026",
    shortcutsCommandsUnavailable: "Les commandes de cet appareil ne sont pas encore en cache. Actualisez l\u2019appareil dans l\u2019onglet Hub du Panneau de contr\xF4le Sofabaton, puis rechargez le tableau de bord.",
    shortcutsCommandsError: "Impossible de charger les commandes de cet appareil. Rechargez le tableau de bord et r\xE9essayez.",
    noteDefaultLayout: "Utilis\xE9e pour les activit\xE9s sans disposition propre",
    noteDeviceDefaultLayout: "Utilis\xE9e pour les appareils sans disposition propre",
    noteCustomActivityLayout: "Disposition d\u2019activit\xE9 personnalis\xE9e utilis\xE9e",
    noteCustomDeviceLayout: "Disposition d\u2019appareil personnalis\xE9e utilis\xE9e",
    noteUsingActivityDefault: "Disposition par d\xE9faut des activit\xE9s utilis\xE9e",
    noteUsingDeviceDefault: "Disposition par d\xE9faut des appareils utilis\xE9e"
  },
  groups: {
    activity: "Activit\xE9/appareil",
    macro_favorites: "Macros/favoris",
    macros_row: "Ligne des macros",
    favorites_row: "Ligne des favoris",
    dpad: "Pav\xE9 directionnel",
    nav: "Retour/Accueil/Menu",
    mid: "Volume/Cha\xEEne",
    media: "Lecture",
    colors: "Touches de couleur",
    abc: "A/B/C",
    shortcuts: "Raccourcis"
  },
  keys: {
    up: "Haut",
    down: "Bas",
    left: "Gauche",
    right: "Droite",
    ok: "OK",
    back: "Retour",
    home: "Accueil",
    menu: "Menu",
    volup: "Volume +",
    voldn: "Volume -",
    mute: "Muet",
    chup: "Cha\xEEne +",
    chdn: "Cha\xEEne -",
    guide: "Guide",
    dvr: "DVR",
    play: "Lecture",
    exit: "EXIT",
    rew: "Retour rapide",
    pause: "Pause",
    fwd: "Avance rapide",
    red: "Rouge",
    green: "Vert",
    yellow: "Jaune",
    blue: "Bleu",
    a: "A",
    b: "B",
    c: "C",
    num0: "0",
    num1: "1",
    num2: "2",
    num3: "3",
    num4: "4",
    num5: "5",
    num6: "6",
    num7: "7",
    num8: "8",
    num9: "9",
    numdash: "-",
    numenter: "Entr\xE9e"
  }
};
registerRemoteCardTranslation("fr", REMOTE_CARD_STRINGS_FR);

// remote-card/src/remote-card-translations/nl.ts
var REMOTE_CARD_STRINGS_NL = {
  card: {
    selectEntityError: "Selecteer een Sofabaton-entiteit voor afstandsbediening",
    remoteUnavailable: "De afstandsbediening is niet beschikbaar (mogelijk omdat de Sofabaton-app verbonden is).",
    noActivitiesWarning: "Geen activiteiten gevonden in de attributen van de afstandsbediening.",
    noMacros: "Geen macro's beschikbaar",
    noFavorites: "Geen favorieten beschikbaar",
    noCommands: "Geen commando's beschikbaar",
    macrosTab: "Macro's",
    favoritesTab: "Favorieten",
    commandsTab: "Commando's",
    powerButton: "In-/uitschakelen",
    activitySelectLabel: "Activiteit",
    deviceSelectLabel: "Apparaat",
    selectDevice: "Selecteer apparaat",
    allDevicesLayout: "Standaardindeling voor apparaten",
    filterCommands: "Commando's filteren",
    switchToDeviceMode: "Naar apparaatmodus schakelen",
    switchToActivityMode: "Naar activiteitsmodus schakelen",
    deviceKeymapMissing: "De commando's van dit apparaat zijn nog niet gecachet. Vernieuw het apparaat op het tabblad Hub van het Sofabaton-bedieningspaneel en laad daarna het dashboard opnieuw.",
    deviceKeymapError: "Kan de commando's van dit apparaat niet laden.",
    deviceKeymapMissingServer: "Dit apparaat staat niet in de catalogus van de hub. Vernieuw de hub in het Sofabaton-bedieningspaneel en laad deze pagina daarna opnieuw.",
    serverReadFailed: "De hubgegevens konden niet van de server worden geladen. Controleer de verbinding en probeer het opnieuw.",
    controlRefused: "Het commando kon niet worden uitgevoerd. Probeer het opnieuw.",
    poweredOff: "Uitgeschakeld",
    defaultLayout: "Standaardindeling voor activiteiten",
    activityFallback: (id) => `Activiteit ${id}`,
    deviceFallback: (id) => `Apparaat ${id}`,
    pickerName: "Sofabaton virtuele afstandsbediening",
    pickerDescription: "Een configureerbare afstandsbediening voor de Sofabaton X1-, X1S- en X2-integratie."
  },
  sidebar: {
    title: "Virtuele afstandsbediening",
    controlPanel: "Bedieningspaneel",
    hubMenu: "Kies een hub",
    back: "Terug",
    hubReachable: "Bereikbaar",
    linkMissing: (name) => `De hub uit de link is niet gevonden. Je ziet nu ${name}.`,
    hubUnreachable: "Niet bereikbaar",
    noHubs: "Er is nog geen Sofabaton-hub ingesteld.",
    hubUnavailable: "Hub niet beschikbaar",
    remoteUnavailable: "De afstandsbediening voor deze hub is niet beschikbaar.",
    controlPanelLoadFailed: "Het bedieningspaneel kon niet worden geladen. Laad de pagina opnieuw om het nogmaals te proberen.",
    activities: "Activiteiten",
    devices: "Apparaten",
    allOff: "Alles uit",
    off: "Uit",
    modeToggle: "Wisselen tussen activiteiten en apparaten",
    numberPad: "Cijfertoetsen",
    touchpad: "Touchpad",
    touchpadKeyboard: "Gebruik de pijltjestoetsen om te navigeren en Enter om te bevestigen",
    touchpadHelp: "Touchpad: veeg om te bewegen, tik voor OK",
    options: "Opties voor de afstandsbediening",
    navigation: "Navigatie",
    directionPad: "Richtingsknoppen",
    showOnRemote: "Tonen op de afstandsbediening",
    abcButtons: "Knoppen A, B en C",
    dvrExitButtons: "Knoppen DVR en EXIT",
    colorButtons: "Kleurknoppen",
    pullHandle: "Favorieten en macro's openen",
    pullHandleCommands: "Commando's openen",
    close: "Sluiten",
    pinToDock: (name) => `${name} vastzetten in het dock`,
    pinnedToDock: (name) => `${name}, vastgezet in het dock`,
    dockShortcut: "Dock-snelkoppeling",
    dockSwap: "Van kant wisselen",
    dockOnLeft: "Aan de linkerkant",
    dockOnRight: "Aan de rechterkant",
    unpin: "Losmaken",
    dockFull: "Het dock is vol",
    dockIcon: "Pictogram",
    starting: "Wordt gestart",
    poweringOff: "Wordt uitgeschakeld",
    working: "Bezig",
    appConnected: "De Sofabaton-app is verbonden",
    operations: {
      backup_restore: "Back-up wordt hersteld",
      cache_refresh: "Hubcache wordt vernieuwd",
      entity_sync: "Synchronisatie met hub wordt uitgevoerd",
      backup_export: "Back-up wordt gemaakt",
      wifi_deploy: "Wifi Commands worden gesynchroniseerd"
    }
  },
  assist: {
    label: "Knopdrukken registreren",
    waiting: "Wachten op een knopdruk",
    exitEditMode: "Verlaat de bewerkingsmodus om te beginnen",
    captured: (label) => `Vastgelegd: ${label}`,
    notCaptured: "Niet vastgelegd.",
    working: "Bezig\u2026",
    triggersReady: "Triggers klaar voor gebruik",
    createTriggers: "MQTT Discovery-triggers aanmaken",
    startCapturing: "Begin met commando's vastleggen",
    deviceDetectedTitle: "Sofabaton-MQTT-apparaat gedetecteerd.",
    close: "Sluiten",
    alsoActivityTriggers: "Maak ook triggers aan voor activiteitswisselingen.",
    seeDocs: "Bekijk de documentatie voor deze functie.",
    dontShowAgain: "Dit tijdens deze sessie niet opnieuw tonen voor dit apparaat.",
    detectedDevice: (name) => `MQTT-apparaat gedetecteerd: ${name}.`,
    lastCommand: (name) => `Laatste commando: ${name}.`,
    existingTriggers: "Er zijn bestaande MQTT-automatiseringstriggers gevonden.",
    noMqttCommands: "Nog geen MQTT-commando's ontdekt",
    deviceFallback: (id) => `Apparaat ${id}`,
    unknownDevice: "Onbekend apparaat",
    commandFallback: (id) => `Commando ${id}`,
    createdTriggers: (count, deviceLabel) => `${count} MQTT Discovery-triggers aangemaakt voor ${deviceLabel}`,
    createdActivityTriggers: (count) => `${count} activiteitstriggers aangemaakt voor X2 \u2192 Activities`,
    plusActivityTriggers: (count) => ` plus ${count} activiteitstriggers`,
    allTriggersExist: (deviceLabel) => `Alle MQTT Discovery-triggers bestaan al voor ${deviceLabel}`,
    buttonFallback: "Knop",
    activityFallbackLabel: "Activiteit",
    unknown: "Onbekend",
    automationAssistName: "Automatiseringshulp",
    notification: {
      title: "\u{1F6E0}\uFE0F Automatiseringshulp",
      eventButton: (label) => `Knop: ${label}`,
      eventCommand: (label) => `Commando: ${label}`,
      eventActivity: (label) => `Activiteitswissel: ${label}`,
      eventOther: (label) => `Gebeurtenis: ${label}`,
      header: (activityName, eventLabel) => `**Activiteit: ${activityName} | ${eventLabel}**`,
      headerDevice: (deviceName, eventLabel) => `**Apparaat: ${deviceName} | ${eventLabel}**`,
      lovelaceHeading: "\u{1F4CB} **Lovelace-knopcode**",
      lovelaceCopy: "*Kopieer dit naar je dashboard-YAML:*",
      serviceHeading: "\u2699\uFE0F **Service-aanroep (automatisering)**",
      serviceCopy: "*Gebruik dit in je scripts of automatiseringen:*"
    }
  },
  editor: {
    fieldLabels: {
      entity: "Selecteer een Sofabaton-entiteit voor afstandsbediening",
      theme: "Pas een thema toe op de kaart",
      use_background_override: "Achtergrondkleur aanpassen",
      background_override: "Kies een achtergrondkleur",
      max_width: "Maximale kaartbreedte (px)",
      key_style: "Knopstijl"
    },
    generalOptionsTitle: "Algemene opties",
    keyCapture: "Knopdrukken registreren",
    keyCaptureDescription: "Stuur knopdrukken naar de hub: leg knopdrukken vast om direct bruikbare YAML te genereren voor dashboardknoppen en automatiseringen.",
    keyCaptureLearnMore: "Meer informatie over Knopdrukken registreren",
    keyCaptureDocsAria: "Documentatie over Knopdrukken registreren",
    stylingOptions: "Stijlopties",
    keyStyleFlat: "Vlak (zelfde kleur als de kaart)",
    keyStyleTinted: "Getint (knoppen steken af tegen de achtergrond)",
    keyStyleElevated: "Verhoogd (getint met schaduw)",
    keyStyleGlossy: "Glanzend (glimmende, bolle knoppen)",
    tintedPanels: "Getinte panelen",
    tintedPanelsDescription: "Toont een getinte achtergrond achter elke groep knoppen.",
    layoutOptions: "Indelingsopties",
    layoutSelectLabel: "Indeling",
    defaultLayoutOption: "Standaardindeling voor activiteiten",
    allDevicesOption: "Standaardindeling voor apparaten",
    commands: "Commando's",
    power: "Aan/uit-knop",
    modeToggle: "Modusknop",
    deviceModeDescription: "Bedien \xE9\xE9n apparaat dat op de hub is ingesteld met de knoptoewijzingen en volledige lijst met commando's van dat apparaat.",
    longPress: "Herhalen bij ingedrukt houden inschakelen",
    longPressDescription: "Houd een geselecteerde knop ingedrukt om het bijbehorende commando te herhalen, net als op de fysieke afstandsbediening.",
    longPressButtons: "Knoppen",
    enableDeviceMode: "Apparaatmodus inschakelen",
    initialView: "Beginweergave",
    initialViewHelper: "Wat de kaart toont bij het openen",
    openOnCurrentActivity: "Huidige activiteit",
    macrosFavoritesAsRows: "Macro's/favorieten als rijen",
    commandsAsRows: "Commando's als rijen",
    favoriteDeviceNames: "Apparaatnamen tonen",
    rowOptions: (groupLabel2) => `Opties voor ${groupLabel2}`,
    visibleRows: "Zichtbare rijen",
    moveGroupUp: (groupLabel2) => `Verplaats ${groupLabel2} omhoog`,
    moveGroupDown: (groupLabel2) => `Verplaats ${groupLabel2} omlaag`,
    fewerVisibleRows: "Minder zichtbare rijen",
    moreVisibleRows: "Meer zichtbare rijen",
    reorderGroupHandle: (groupLabel2) => `${groupLabel2} verplaatsen (pijltjestoetsen)`,
    macros: "Macro's",
    favorites: "Favorieten",
    volume: "Volume",
    channel: "Kanaal",
    mediaControls: "Afspelen",
    dvr: "DVR",
    numpad: "Cijfertoetsen",
    touchpad: "Touchpad",
    resetDefaultLayout: "Indeling resetten",
    shortcutSlotLeft: "Linker snelkoppeling",
    shortcutSlotMiddle: "Middelste snelkoppeling",
    shortcutSlotRight: "Rechter snelkoppeling",
    shortcutIcon: "Pictogram",
    shortcutCommand: "Commando",
    shortcutReset: "Resetten",
    shortcutCommandMissing: (id) => `Commando ${id} (ontbreekt)`,
    shortcutsCommandsLoading: "Commando's laden\u2026",
    shortcutsCommandsUnavailable: "De commando's van dit apparaat zijn nog niet gecachet. Vernieuw het apparaat op het tabblad Hub van het Sofabaton-bedieningspaneel en laad daarna het dashboard opnieuw.",
    shortcutsCommandsError: "Kan de commando's van dit apparaat niet laden. Laad het dashboard opnieuw en probeer het nogmaals.",
    noteDefaultLayout: "Gebruikt voor activiteiten zonder eigen indeling",
    noteDeviceDefaultLayout: "Gebruikt voor apparaten zonder eigen indeling",
    noteCustomActivityLayout: "Aangepaste activiteitenindeling in gebruik",
    noteCustomDeviceLayout: "Aangepaste apparaatindeling in gebruik",
    noteUsingActivityDefault: "Standaardindeling voor activiteiten in gebruik",
    noteUsingDeviceDefault: "Standaardindeling voor apparaten in gebruik"
  },
  groups: {
    activity: "Activiteit/apparaat",
    macro_favorites: "Macro's/favorieten",
    macros_row: "Macrorij",
    favorites_row: "Favorietenrij",
    dpad: "Richtingsknoppen",
    nav: "Terug/Home/Menu",
    mid: "Volume/kanaal",
    media: "Afspelen",
    colors: "Kleurknoppen",
    abc: "A/B/C",
    shortcuts: "Snelkoppelingen"
  },
  keys: {
    up: "Omhoog",
    down: "Omlaag",
    left: "Links",
    right: "Rechts",
    ok: "OK",
    back: "Terug",
    home: "Home",
    menu: "Menu",
    volup: "Vol +",
    voldn: "Vol -",
    mute: "Dempen",
    chup: "CH +",
    chdn: "CH -",
    guide: "Gids",
    dvr: "DVR",
    play: "Afspelen",
    exit: "EXIT",
    rew: "Terugspoelen",
    pause: "Pauze",
    fwd: "Vooruitspoelen",
    red: "Rood",
    green: "Groen",
    yellow: "Geel",
    blue: "Blauw",
    a: "A",
    b: "B",
    c: "C",
    num0: "0",
    num1: "1",
    num2: "2",
    num3: "3",
    num4: "4",
    num5: "5",
    num6: "6",
    num7: "7",
    num8: "8",
    num9: "9",
    numdash: "-",
    numenter: "Enter"
  }
};
registerRemoteCardTranslation("nl", REMOTE_CARD_STRINGS_NL);

// remote-card/src/remote-card-translations/zh-hans.ts
var REMOTE_CARD_STRINGS_ZH_HANS = {
  card: {
    selectEntityError: "\u8BF7\u9009\u62E9 Sofabaton \u9065\u63A7\u5B9E\u4F53",
    remoteUnavailable: "\u9065\u63A7\u4E0D\u53EF\u7528\uFF08\u53EF\u80FD\u662F\u56E0\u4E3A Sofabaton \u5E94\u7528\u5DF2\u8FDE\u63A5\uFF09\u3002",
    noActivitiesWarning: "\u5728\u9065\u63A7\u5C5E\u6027\u4E2D\u672A\u627E\u5230\u6D3B\u52A8\u3002",
    noMacros: "\u6CA1\u6709\u53EF\u7528\u7684\u5B8F",
    noFavorites: "\u6CA1\u6709\u53EF\u7528\u7684\u6536\u85CF",
    noCommands: "\u6CA1\u6709\u53EF\u7528\u547D\u4EE4",
    macrosTab: "\u5B8F",
    favoritesTab: "\u6536\u85CF",
    commandsTab: "\u547D\u4EE4",
    powerButton: "\u5207\u6362\u7535\u6E90",
    activitySelectLabel: "\u6D3B\u52A8",
    deviceSelectLabel: "\u8BBE\u5907",
    selectDevice: "\u9009\u62E9\u8BBE\u5907",
    allDevicesLayout: "\u9ED8\u8BA4\u8BBE\u5907\u5E03\u5C40",
    filterCommands: "\u7B5B\u9009\u547D\u4EE4",
    switchToDeviceMode: "\u5207\u6362\u5230\u8BBE\u5907\u6A21\u5F0F",
    switchToActivityMode: "\u5207\u6362\u5230\u6D3B\u52A8\u6A21\u5F0F",
    deviceKeymapMissing: "\u6B64\u8BBE\u5907\u7684\u547D\u4EE4\u5C1A\u672A\u7F13\u5B58\u3002\u8BF7\u5728 Sofabaton \u63A7\u5236\u9762\u677F\u7684 Hub \u6807\u7B7E\u9875\u4E2D\u5237\u65B0\u6B64\u8BBE\u5907\uFF0C\u7136\u540E\u91CD\u65B0\u52A0\u8F7D\u4EEA\u8868\u677F\u3002",
    deviceKeymapError: "\u65E0\u6CD5\u52A0\u8F7D\u6B64\u8BBE\u5907\u7684\u547D\u4EE4\u3002",
    deviceKeymapMissingServer: "\u6B64\u8BBE\u5907\u4E0D\u5728 Hub \u7684\u76EE\u5F55\u4E2D\u3002\u8BF7\u5728 Sofabaton \u63A7\u5236\u9762\u677F\u4E2D\u5237\u65B0 Hub\uFF0C\u7136\u540E\u91CD\u65B0\u52A0\u8F7D\u6B64\u9875\u9762\u3002",
    serverReadFailed: "\u65E0\u6CD5\u4ECE\u670D\u52A1\u5668\u52A0\u8F7D Hub \u6570\u636E\u3002\u8BF7\u68C0\u67E5\u8FDE\u63A5\u540E\u91CD\u8BD5\u3002",
    controlRefused: "\u65E0\u6CD5\u5B8C\u6210\u8BE5\u547D\u4EE4\u3002\u8BF7\u91CD\u8BD5\u3002",
    poweredOff: "\u5DF2\u5173\u673A",
    defaultLayout: "\u9ED8\u8BA4\u6D3B\u52A8\u5E03\u5C40",
    activityFallback: (id) => `\u6D3B\u52A8 ${id}`,
    deviceFallback: (id) => `\u8BBE\u5907 ${id}`,
    pickerName: "Sofabaton \u865A\u62DF\u9065\u63A7\u5668",
    pickerDescription: "\u9002\u7528\u4E8E Sofabaton X1\u3001X1S \u548C X2 \u96C6\u6210\u7684\u53EF\u914D\u7F6E\u9065\u63A7\u5668\u3002"
  },
  sidebar: {
    title: "\u865A\u62DF\u9065\u63A7\u5668",
    controlPanel: "\u63A7\u5236\u9762\u677F",
    hubMenu: "\u9009\u62E9 Hub",
    back: "\u8FD4\u56DE",
    hubReachable: "\u53EF\u8FDE\u63A5",
    linkMissing: (name) => `\u627E\u4E0D\u5230\u94FE\u63A5\u6307\u5B9A\u7684 Hub\u3002\u5F53\u524D\u663E\u793A\u7684\u662F ${name}\u3002`,
    hubUnreachable: "\u65E0\u6CD5\u8FDE\u63A5",
    noHubs: "\u5C1A\u672A\u8BBE\u7F6E\u4EFB\u4F55 Sofabaton Hub\u3002",
    hubUnavailable: "Hub \u4E0D\u53EF\u7528",
    remoteUnavailable: "\u6B64 Hub \u7684\u9065\u63A7\u5B9E\u4F53\u4E0D\u53EF\u7528\u3002",
    controlPanelLoadFailed: "\u65E0\u6CD5\u52A0\u8F7D\u63A7\u5236\u9762\u677F\u3002\u8BF7\u91CD\u65B0\u52A0\u8F7D\u9875\u9762\u540E\u91CD\u8BD5\u3002",
    activities: "\u6D3B\u52A8",
    devices: "\u8BBE\u5907",
    allOff: "\u5168\u90E8\u5173\u95ED",
    off: "\u5173\u95ED",
    modeToggle: "\u5728\u6D3B\u52A8\u548C\u8BBE\u5907\u4E4B\u95F4\u5207\u6362",
    numberPad: "\u6570\u5B57\u952E\u76D8",
    touchpad: "\u89E6\u63A7\u677F",
    touchpadKeyboard: "\u4F7F\u7528\u65B9\u5411\u952E\u79FB\u52A8\uFF0C\u6309\u56DE\u8F66\u952E\u786E\u5B9A",
    touchpadHelp: "\u89E6\u63A7\u677F\uFF1A\u6ED1\u52A8\u79FB\u52A8\uFF0C\u8F7B\u70B9\u786E\u5B9A",
    options: "\u9065\u63A7\u5668\u9009\u9879",
    navigation: "\u5BFC\u822A",
    directionPad: "\u65B9\u5411\u952E",
    showOnRemote: "\u5728\u9065\u63A7\u5668\u4E0A\u663E\u793A",
    abcButtons: "A\u3001B\u3001C \u6309\u952E",
    dvrExitButtons: "DVR \u548C EXIT \u6309\u952E",
    colorButtons: "\u5F69\u8272\u6309\u952E",
    pullHandle: "\u6253\u5F00\u6536\u85CF\u548C\u5B8F",
    pullHandleCommands: "\u6253\u5F00\u547D\u4EE4",
    close: "\u5173\u95ED",
    pinToDock: (name) => `\u5C06 ${name} \u56FA\u5B9A\u5230\u5E95\u680F`,
    pinnedToDock: (name) => `${name}\uFF0C\u5DF2\u56FA\u5B9A\u5230\u5E95\u680F`,
    dockShortcut: "\u5E95\u680F\u5FEB\u6377\u6309\u952E",
    dockSwap: "\u5DE6\u53F3\u4E92\u6362",
    dockOnLeft: "\u5728\u5DE6\u4FA7",
    dockOnRight: "\u5728\u53F3\u4FA7",
    unpin: "\u53D6\u6D88\u56FA\u5B9A",
    dockFull: "\u5E95\u680F\u5DF2\u6EE1",
    dockIcon: "\u56FE\u6807",
    starting: "\u6B63\u5728\u542F\u52A8",
    poweringOff: "\u6B63\u5728\u5173\u95ED",
    working: "\u6B63\u5728\u5904\u7406",
    appConnected: "Sofabaton \u5E94\u7528\u5DF2\u8FDE\u63A5",
    operations: {
      backup_restore: "\u6B63\u5728\u6062\u590D\u5907\u4EFD",
      cache_refresh: "\u6B63\u5728\u5237\u65B0 Hub \u7F13\u5B58",
      entity_sync: "\u6B63\u5728\u4E0E Hub \u540C\u6B65",
      backup_export: "\u6B63\u5728\u521B\u5EFA\u5907\u4EFD",
      wifi_deploy: "\u6B63\u5728\u540C\u6B65 Wifi Commands"
    }
  },
  assist: {
    label: "\u6309\u952E\u6355\u83B7",
    waiting: "\u7B49\u5F85\u6309\u952E",
    exitEditMode: "\u9000\u51FA\u7F16\u8F91\u6A21\u5F0F\u540E\u5373\u53EF\u5F00\u59CB",
    captured: (label) => `\u5DF2\u6355\u83B7\uFF1A${label}`,
    notCaptured: "\u5C1A\u672A\u6355\u83B7\u3002",
    working: "\u6B63\u5728\u5904\u7406\u2026",
    triggersReady: "\u89E6\u53D1\u5668\u5DF2\u5C31\u7EEA",
    createTriggers: "\u521B\u5EFA MQTT Discovery \u89E6\u53D1\u5668",
    startCapturing: "\u5F00\u59CB\u6355\u83B7\u547D\u4EE4",
    deviceDetectedTitle: "\u5DF2\u68C0\u6D4B\u5230 Sofabaton MQTT \u8BBE\u5907\u3002",
    close: "\u5173\u95ED",
    alsoActivityTriggers: "\u540C\u65F6\u4E3A\u6D3B\u52A8\u53D8\u66F4\u521B\u5EFA\u89E6\u53D1\u5668\u3002",
    seeDocs: "\u67E5\u770B\u6B64\u529F\u80FD\u7684\u6587\u6863\u3002",
    dontShowAgain: "\u672C\u6B21\u4F1A\u8BDD\u4E2D\u4E0D\u518D\u4E3A\u6B64\u8BBE\u5907\u663E\u793A\u6B64\u63D0\u793A\u3002",
    detectedDevice: (name) => `\u68C0\u6D4B\u5230 MQTT \u8BBE\u5907\uFF1A${name}\u3002`,
    lastCommand: (name) => `\u6700\u540E\u4E00\u4E2A\u547D\u4EE4\uFF1A${name}\u3002`,
    existingTriggers: "\u53D1\u73B0\u5DF2\u6709\u7684 MQTT \u81EA\u52A8\u5316\u89E6\u53D1\u5668\u3002",
    noMqttCommands: "\u5C1A\u672A\u53D1\u73B0 MQTT \u547D\u4EE4",
    deviceFallback: (id) => `\u8BBE\u5907 ${id}`,
    unknownDevice: "\u672A\u77E5\u8BBE\u5907",
    commandFallback: (id) => `\u547D\u4EE4 ${id}`,
    createdTriggers: (count, deviceLabel) => `\u5DF2\u4E3A\u201C${deviceLabel}\u201D\u521B\u5EFA ${count} \u4E2A MQTT Discovery \u89E6\u53D1\u5668`,
    createdActivityTriggers: (count) => `\u5DF2\u4E3A X2 \u2192 \u6D3B\u52A8\u521B\u5EFA ${count} \u4E2A\u6D3B\u52A8\u89E6\u53D1\u5668`,
    plusActivityTriggers: (count) => `\uFF0C\u53E6\u521B\u5EFA ${count} \u4E2A\u6D3B\u52A8\u89E6\u53D1\u5668`,
    allTriggersExist: (deviceLabel) => `\u201C${deviceLabel}\u201D\u7684\u6240\u6709 MQTT Discovery \u89E6\u53D1\u5668\u5747\u5DF2\u5B58\u5728`,
    buttonFallback: "\u6309\u952E",
    activityFallbackLabel: "\u6D3B\u52A8",
    unknown: "\u672A\u77E5",
    automationAssistName: "\u81EA\u52A8\u5316\u52A9\u624B",
    notification: {
      title: "\u{1F6E0}\uFE0F \u81EA\u52A8\u5316\u52A9\u624B",
      eventButton: (label) => `\u6309\u952E\uFF1A${label}`,
      eventCommand: (label) => `\u547D\u4EE4\uFF1A${label}`,
      eventActivity: (label) => `\u6D3B\u52A8\u53D8\u66F4\uFF1A${label}`,
      eventOther: (label) => `\u4E8B\u4EF6\uFF1A${label}`,
      header: (activityName, eventLabel) => `**\u6D3B\u52A8\uFF1A${activityName} | ${eventLabel}**`,
      headerDevice: (deviceName, eventLabel) => `**\u8BBE\u5907\uFF1A${deviceName} | ${eventLabel}**`,
      lovelaceHeading: "\u{1F4CB} **Lovelace \u6309\u94AE\u4EE3\u7801**",
      lovelaceCopy: "*\u5C06\u5176\u590D\u5236\u5230\u4EEA\u8868\u677F YAML \u4E2D\uFF1A*",
      serviceHeading: "\u2699\uFE0F **\u670D\u52A1\u8C03\u7528\uFF08\u81EA\u52A8\u5316\uFF09**",
      serviceCopy: "*\u5728\u811A\u672C\u6216\u81EA\u52A8\u5316\u4E2D\u4F7F\u7528\u6B64\u5185\u5BB9\uFF1A*"
    }
  },
  editor: {
    fieldLabels: {
      entity: "\u9009\u62E9 Sofabaton \u9065\u63A7\u5B9E\u4F53",
      theme: "\u4E3A\u5361\u7247\u5E94\u7528\u4E3B\u9898",
      use_background_override: "\u81EA\u5B9A\u4E49\u80CC\u666F\u989C\u8272",
      background_override: "\u9009\u62E9\u80CC\u666F\u989C\u8272",
      max_width: "\u5361\u7247\u6700\u5927\u5BBD\u5EA6\uFF08px\uFF09",
      key_style: "\u6309\u952E\u6837\u5F0F"
    },
    generalOptionsTitle: "\u5E38\u89C4\u9009\u9879",
    keyCapture: "\u6309\u952E\u6355\u83B7",
    keyCaptureDescription: "\u5C06\u6309\u952E\u64CD\u4F5C\u53D1\u9001\u5230 Hub\uFF0C\u4EE5\u751F\u6210\u53EF\u76F4\u63A5\u7528\u4E8E\u4EEA\u8868\u677F\u6309\u94AE\u548C\u81EA\u52A8\u5316\u7684 YAML\u3002",
    keyCaptureLearnMore: "\u8BE6\u7EC6\u4E86\u89E3\u6309\u952E\u6355\u83B7",
    keyCaptureDocsAria: "\u6309\u952E\u6355\u83B7\u6587\u6863",
    stylingOptions: "\u6837\u5F0F\u9009\u9879",
    keyStyleFlat: "\u6241\u5E73\uFF08\u4E0E\u5361\u7247\u80CC\u666F\u76F8\u540C\uFF09",
    keyStyleTinted: "\u7740\u8272\uFF08\u6309\u952E\u4E0E\u80CC\u666F\u533A\u5206\u5F00\uFF09",
    keyStyleElevated: "\u60AC\u6D6E\uFF08\u7740\u8272\u5E76\u5E26\u9634\u5F71\uFF09",
    keyStyleGlossy: "\u5149\u6CFD\uFF08\u6709\u5149\u6CFD\u7684\u7ACB\u4F53\u6309\u952E\uFF09",
    tintedPanels: "\u7740\u8272\u9762\u677F",
    tintedPanelsDescription: "\u5728\u6BCF\u7EC4\u6309\u952E\u540E\u65B9\u663E\u793A\u7740\u8272\u80CC\u666F\u3002",
    layoutOptions: "\u5E03\u5C40\u9009\u9879",
    layoutSelectLabel: "\u5E03\u5C40",
    defaultLayoutOption: "\u9ED8\u8BA4\u6D3B\u52A8\u5E03\u5C40",
    allDevicesOption: "\u9ED8\u8BA4\u8BBE\u5907\u5E03\u5C40",
    commands: "\u547D\u4EE4",
    power: "\u7535\u6E90\u6309\u94AE",
    modeToggle: "\u6A21\u5F0F\u5207\u6362",
    deviceModeDescription: "\u63A7\u5236 Hub \u4E2D\u914D\u7F6E\u7684\u5355\u4E2A\u8BBE\u5907\uFF0C\u5E76\u4F7F\u7528\u8BE5\u8BBE\u5907\u81EA\u5DF1\u7684\u6309\u952E\u5206\u914D\u548C\u5B8C\u6574\u547D\u4EE4\u5217\u8868\u3002",
    longPress: "\u542F\u7528\u957F\u6309\u91CD\u590D\u53D1\u9001",
    longPressDescription: "\u6309\u4F4F\u6240\u9009\u6309\u952E\u53EF\u91CD\u590D\u53D1\u9001\u5176\u547D\u4EE4\uFF0C\u5C31\u50CF\u4F7F\u7528\u7269\u7406\u9065\u63A7\u5668\u4E00\u6837\u3002",
    longPressButtons: "\u6309\u952E",
    enableDeviceMode: "\u542F\u7528\u8BBE\u5907\u6A21\u5F0F",
    initialView: "\u521D\u59CB\u89C6\u56FE",
    initialViewHelper: "\u5361\u7247\u6253\u5F00\u65F6\u663E\u793A\u7684\u5185\u5BB9",
    openOnCurrentActivity: "\u5F53\u524D\u6D3B\u52A8",
    macrosFavoritesAsRows: "\u5C06\u5B8F/\u6536\u85CF\u663E\u793A\u4E3A\u884C",
    commandsAsRows: "\u5C06\u547D\u4EE4\u663E\u793A\u4E3A\u884C",
    favoriteDeviceNames: "\u663E\u793A\u8BBE\u5907\u540D\u79F0",
    rowOptions: (groupLabel2) => `${groupLabel2}\u9009\u9879`,
    visibleRows: "\u53EF\u89C1\u884C",
    moveGroupUp: (groupLabel2) => `\u5C06${groupLabel2}\u4E0A\u79FB`,
    moveGroupDown: (groupLabel2) => `\u5C06${groupLabel2}\u4E0B\u79FB`,
    fewerVisibleRows: "\u51CF\u5C11\u53EF\u89C1\u884C\u6570",
    moreVisibleRows: "\u589E\u52A0\u53EF\u89C1\u884C\u6570",
    reorderGroupHandle: (groupLabel2) => `\u8C03\u6574${groupLabel2}\u7684\u987A\u5E8F\uFF08\u65B9\u5411\u952E\uFF09`,
    macros: "\u5B8F",
    favorites: "\u6536\u85CF",
    volume: "\u97F3\u91CF",
    channel: "\u9891\u9053",
    mediaControls: "\u64AD\u653E",
    dvr: "DVR",
    numpad: "\u6570\u5B57\u952E\u76D8",
    touchpad: "\u89E6\u63A7\u677F",
    resetDefaultLayout: "\u91CD\u7F6E\u5E03\u5C40",
    shortcutSlotLeft: "\u5DE6\u4FA7\u5FEB\u6377\u6309\u952E",
    shortcutSlotMiddle: "\u4E2D\u95F4\u5FEB\u6377\u6309\u952E",
    shortcutSlotRight: "\u53F3\u4FA7\u5FEB\u6377\u6309\u952E",
    shortcutIcon: "\u56FE\u6807",
    shortcutCommand: "\u547D\u4EE4",
    shortcutReset: "\u91CD\u7F6E",
    shortcutCommandMissing: (id) => `\u547D\u4EE4 ${id}\uFF08\u7F3A\u5931\uFF09`,
    shortcutsCommandsLoading: "\u6B63\u5728\u52A0\u8F7D\u547D\u4EE4\u2026",
    shortcutsCommandsUnavailable: "\u6B64\u8BBE\u5907\u7684\u547D\u4EE4\u5C1A\u672A\u7F13\u5B58\u3002\u8BF7\u5728 Sofabaton \u63A7\u5236\u9762\u677F\u7684 Hub \u6807\u7B7E\u9875\u4E2D\u5237\u65B0\u6B64\u8BBE\u5907\uFF0C\u7136\u540E\u91CD\u65B0\u52A0\u8F7D\u4EEA\u8868\u677F\u3002",
    shortcutsCommandsError: "\u65E0\u6CD5\u52A0\u8F7D\u6B64\u8BBE\u5907\u7684\u547D\u4EE4\u3002\u8BF7\u91CD\u65B0\u52A0\u8F7D\u4EEA\u8868\u677F\uFF0C\u7136\u540E\u91CD\u8BD5\u3002",
    noteDefaultLayout: "\u7528\u4E8E\u6CA1\u6709\u5355\u72EC\u5E03\u5C40\u7684\u6D3B\u52A8",
    noteDeviceDefaultLayout: "\u7528\u4E8E\u6CA1\u6709\u5355\u72EC\u5E03\u5C40\u7684\u8BBE\u5907",
    noteCustomActivityLayout: "\u6B63\u5728\u4F7F\u7528\u81EA\u5B9A\u4E49\u6D3B\u52A8\u5E03\u5C40",
    noteCustomDeviceLayout: "\u6B63\u5728\u4F7F\u7528\u81EA\u5B9A\u4E49\u8BBE\u5907\u5E03\u5C40",
    noteUsingActivityDefault: "\u6B63\u5728\u4F7F\u7528\u9ED8\u8BA4\u6D3B\u52A8\u5E03\u5C40",
    noteUsingDeviceDefault: "\u6B63\u5728\u4F7F\u7528\u9ED8\u8BA4\u8BBE\u5907\u5E03\u5C40"
  },
  groups: {
    activity: "\u6D3B\u52A8/\u8BBE\u5907",
    macro_favorites: "\u5B8F/\u6536\u85CF",
    macros_row: "\u5B8F\u884C",
    favorites_row: "\u6536\u85CF\u884C",
    dpad: "\u65B9\u5411\u952E",
    nav: "\u8FD4\u56DE/\u4E3B\u9875/\u83DC\u5355",
    mid: "\u97F3\u91CF/\u9891\u9053",
    media: "\u64AD\u653E",
    colors: "\u5F69\u8272\u6309\u952E",
    abc: "A/B/C",
    shortcuts: "\u5FEB\u6377\u6309\u952E"
  },
  keys: {
    up: "\u4E0A",
    down: "\u4E0B",
    left: "\u5DE6",
    right: "\u53F3",
    ok: "\u786E\u5B9A",
    back: "\u8FD4\u56DE",
    home: "\u4E3B\u9875",
    menu: "\u83DC\u5355",
    volup: "\u97F3\u91CF +",
    voldn: "\u97F3\u91CF -",
    mute: "\u9759\u97F3",
    chup: "\u9891\u9053 +",
    chdn: "\u9891\u9053 -",
    guide: "\u8282\u76EE\u6307\u5357",
    dvr: "DVR",
    play: "\u64AD\u653E",
    exit: "EXIT",
    rew: "\u5FEB\u9000",
    pause: "\u6682\u505C",
    fwd: "\u5FEB\u8FDB",
    red: "\u7EA2",
    green: "\u7EFF",
    yellow: "\u9EC4",
    blue: "\u84DD",
    a: "A",
    b: "B",
    c: "C",
    num0: "0",
    num1: "1",
    num2: "2",
    num3: "3",
    num4: "4",
    num5: "5",
    num6: "6",
    num7: "7",
    num8: "8",
    num9: "9",
    numdash: "-",
    numenter: "\u786E\u8BA4 (E)"
  }
};
registerRemoteCardTranslation("zh-hans", REMOTE_CARD_STRINGS_ZH_HANS);

// remote-card/src/remote-card.ts
var win = window;
logPillsOnce();
if (!customElements.get(EDITOR))
  customElements.define(EDITOR, SofabatonRemoteCardEditor);
if (!customElements.get(TYPE)) customElements.define(TYPE, SofabatonRemoteCard);
win.customCards = win.customCards || [];
if (!win.customCards.some((c7) => c7.type === TYPE)) {
  win.customCards.push({
    type: TYPE,
    // Getters, so the picker shows the active language rather than the
    // English the module saw at load time (CR-X7-2).
    get name() {
      return str().card.pickerName;
    },
    get description() {
      return str().card.pickerDescription;
    },
    // Card picker (HA 2026.6+): recommend this card for Sofabaton remote
    // entities, which is exactly what it binds to.
    getEntitySuggestion: (hass, entityId) => {
      if (!entityId.startsWith("remote.")) return null;
      const platform = String(hass?.entities?.[entityId]?.platform || "");
      if (platform !== "sofabaton_x1s" && platform !== "sofabaton_hub") return null;
      return { config: { type: `custom:${TYPE}`, entity: entityId } };
    }
  });
}
