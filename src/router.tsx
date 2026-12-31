import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { routeTree } from "./routeTree.gen";

// Marks our own inline scripts as allowed by the script policy (src/server/security-headers.ts).
const cspNonce = createIsomorphicFn()
  .server(() => getRequestHeader("x-csp-nonce"))
  .client(() => undefined); // in the browser the router reads it from the page itself

export const getRouter = () => {
  const queryClient = new QueryClient();

  const nonce = cspNonce();

  const router = createRouter({
    ...(nonce ? { ssr: { nonce } } : {}),
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  return router;
};
