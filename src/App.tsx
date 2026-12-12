import { useState } from "react";
import { BrowserRouter } from "react-router-dom";
import { AppShell, createQueryClient } from "./AppShell";

/**
 * Client app: BrowserRouter + the shared AppShell. The server counterpart is
 * src/entry-server.tsx (StaticRouter + the same AppShell).
 */
const App = () => {
  const [queryClient] = useState(createQueryClient);
  return (
    // v7_startTransition: navigating to a lazily loaded app page keeps the
    // current page on screen until the chunk is there (no blank flash).
    <BrowserRouter future={{ v7_startTransition: true }}>
      <AppShell queryClient={queryClient} />
    </BrowserRouter>
  );
};

export default App;
