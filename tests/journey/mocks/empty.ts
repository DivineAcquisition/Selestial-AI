/** Server-only parts of Next.js and the sign-in service that no screen in the journey calls. */
export const headers = async () => new Headers();
export const cookies = async () => ({ get: () => undefined });
export const NextResponse = Response;
export const after = () => undefined;
export const auth = async () => ({ userId: null, sessionId: null });
export const clerkClient = async () => ({});
