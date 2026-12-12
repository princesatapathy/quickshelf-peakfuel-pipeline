// Shared by gemini-client.ts and groq-client.ts -- both raced an in-flight
// SDK call against their own inline Promise.race + setTimeout + clearTimeout
// block, identical except for the ms value and the error message. Pulled
// out once so both sides can't drift on the clearTimeout-in-finally detail
// that actually matters (an uncleared timer firing after the real call
// already settled).
export async function withTimeoutBudget<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  let timeoutHandle: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error(timeoutMessage)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timeoutHandle!);
  }
}
