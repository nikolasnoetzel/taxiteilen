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
    <BrowserRouter>
      <AppShell queryClient={queryClient} />
    </BrowserRouter>
  );
};

export default App;
