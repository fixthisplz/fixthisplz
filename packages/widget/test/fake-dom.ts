/* Hand-made fake cloned tree shared by the capture tests: just what the masking and pseudo repair touch (no jsdom). */

/**
 * Hands a hand-made fake to code typed for the real DOM. The fakes implement only what the code under test reads,
 * so they are not structurally DOM objects: this is the single place where the tests cast them.
 */
export const fake = <T>(value: unknown): T => value as T;

export interface FakeText {
	nodeType: 3;
	data: string;
	readonly textContent: string;
}

export interface FakeElement {
	nodeType: 1;
	tagName: string;
	ownerDocument: typeof doc;
	childNodes: Array<FakeElement | FakeText>;
	attrs: Record<string, unknown>;
	style: {
		setProperty(name: string, value: string, priority?: string): void;
		get(name: string): string | undefined;
	};
	contains?: (node: unknown) => boolean;
	getAttribute(name: string): string | null;
	setAttribute(name: string, value: unknown): void;
	removeAttribute(name: string): void;
	hasAttribute(name: string): boolean;
	matches(selector: string): boolean;
	readonly firstChild: FakeElement | FakeText | null;
	removeChild<C extends FakeElement | FakeText>(child: C): C;
	appendChild<C extends FakeElement | FakeText>(child: C): C;
	textContent: string;
}

export const doc = {
	createTextNode: (data: string): FakeText => text(data),
	createElement: (tag: string): FakeElement => el(tag),
};

function text(data: string): FakeText {
	return {
		nodeType: 3,
		data,
		get textContent() {
			return this.data;
		},
	};
}

export function el(
	tag: string,
	attrs: Record<string, unknown> = {},
	children: Array<FakeElement | FakeText | string> = [],
): FakeElement {
	const styles = new Map<string, [string, string | undefined]>();
	const node: FakeElement = {
		nodeType: 1,
		tagName: tag.toUpperCase(),
		ownerDocument: doc,
		childNodes: [],
		attrs: { ...attrs },
		style: {
			setProperty: (name, value, priority) => styles.set(name, [value, priority]),
			get: (name) => styles.get(name)?.[0],
		},
		getAttribute(name) {
			return Object.hasOwn(this.attrs, name) ? String(this.attrs[name]) : null;
		},
		setAttribute(name, value) {
			this.attrs[name] = String(value);
		},
		removeAttribute(name) {
			delete this.attrs[name];
		},
		hasAttribute(name) {
			return Object.hasOwn(this.attrs, name);
		},
		matches(selector) {
			const attr = /^\[([\w-]+)\]$/.exec(selector);
			if (attr) return this.hasAttribute(attr[1] as string);
			if (selector.startsWith(".")) return (this.getAttribute("class") || "").split(/\s+/).includes(selector.slice(1));
			throw new SyntaxError(`unsupported selector ${selector}`);
		},
		get firstChild() {
			return this.childNodes[0] || null;
		},
		removeChild(child) {
			this.childNodes.splice(this.childNodes.indexOf(child), 1);
			return child;
		},
		appendChild(child) {
			this.childNodes.push(child);
			return child;
		},
		get textContent() {
			return this.childNodes.map((c) => c.textContent).join("");
		},
		set textContent(value) {
			this.childNodes = [text(value)];
		},
	};
	for (const c of children) node.appendChild(typeof c === "string" ? text(c) : c);
	return node;
}

export const serialize = (node: FakeElement | FakeText): string =>
	node.nodeType === 3
		? node.data
		: `<${node.tagName} ${JSON.stringify(node.attrs)}>${node.childNodes.map(serialize).join("")}</${node.tagName}>`;
