import type { AuthSession, CharacterSummary } from "../../types";
import { SectionIntro } from "../ui/SectionIntro";
import { AccountFactsCard } from "../account/AccountFactsCard";
import { CharacterListCard } from "../account/CharacterListCard";
import { PasswordCard } from "../account/PasswordCard";

interface AccountSectionProps {
  apiUrl: string;
  session: AuthSession;
  characters: CharacterSummary[] | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  onLogout: () => void;
}

/** Sección de cuenta: credenciales y personajes asociados. */
export function AccountSection({ apiUrl, session, characters, loading, error, onReload, onLogout }: AccountSectionProps) {
  return (
    <div className="section-stack">
      <SectionIntro
        eyebrow="Cuenta del servidor"
        title="Tu espacio en el reino"
        description="Estos son los datos de tu cuenta y los personajes que el servidor tiene asociados a ella."
      />
      <div className="two-column-grid account-grid">
        <AccountFactsCard session={session} onLogout={onLogout} />
        <CharacterListCard characters={characters} loading={loading} error={error} onReload={onReload} />
      </div>
      <PasswordCard apiUrl={apiUrl} token={session.token} />
    </div>
  );
}
