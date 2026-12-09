/* Package entry. Importing it has no side effects and does not touch window or document (safe in SSR): everything
 * starts in FixThisPlz.init(). The reporter, the annotation editor and the DOM capture are chunks loaded on demand. */

export { FixThisPlz } from "./fixthisplz.js";
export type { MessageKey, Messages } from "./lib/i18n.js";
export type {
	ButtonIcon,
	ButtonOptions,
	ButtonPosition,
	CallbackOptions,
	CaptchaOptions,
	CaptchaProvider,
	CollectOptions,
	DialogOptions,
	DialogTheme,
	EndpointOptions,
	ExportFormat,
	FixThisPlzOptions,
	MaskingOptions,
	Submission,
	SubmitResult,
} from "./options.js";
