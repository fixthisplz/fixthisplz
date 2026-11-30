const rules = new Map<string, Intl.PluralRules>();

/** The form of a word for a count in a language (`Intl.PluralRules`: French counts 0 as singular). */
export function plural(locale: string, count: number, forms: { one: string; other: string }): string {
	let rule = rules.get(locale);
	if (!rule) {
		rule = new Intl.PluralRules(locale);
		rules.set(locale, rule);
	}
	return rule.select(count) === "one" ? forms.one : forms.other;
}
