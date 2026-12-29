import { Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { Landing } from "./pages/Landing";
import { Download } from "./pages/Download";
import { Faq } from "./pages/Faq";
import { Account } from "./pages/Account";

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Landing />} />
        <Route path="/descargar" element={<Download />} />
        <Route path="/faq" element={<Faq />} />
        <Route path="/cuenta" element={<Account />} />
        <Route path="*" element={<Landing />} />
      </Route>
    </Routes>
  );
}
