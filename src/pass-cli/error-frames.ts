export function cliErrorFrames(text: unknown): string[] {
  if (typeof text !== "string") return [];
  return text
    .toLowerCase()
    .split(/\r?\n/)
    .flatMap((line) => {
      const frame = line.trim().replace(/^(?:(?:error:|\d+:)\s*)+/, "");
      const nested = frame.replace(
        /^(?:error (?:loading (?:local session|from storage)|getting (?:user info|personal access token name)):\s*)+/,
        "",
      );
      return [frame, nested];
    });
}
