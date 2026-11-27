/** Hands a file the hub answered to the browser to save, as `name`. */
export function saveFile(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	// Revoked once the browser has started the download, which reads the address after the click.
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
