/** "a, b ;c" or ["a","b"] -> ["a","b","c"]; drops empty values and values without an @. */
export function splitEmails(value: unknown): string[] {
	if (value === undefined || value === null) return [];
	const parts = Array.isArray(value)
		? value.flatMap((v) => (Array.isArray(v) ? v : [v])).map((v) => String(v ?? ''))
		: String(value).split(/[,;\n\s]+/);
	return parts.map((s) => s.trim()).filter((s) => s.includes('@'));
}
