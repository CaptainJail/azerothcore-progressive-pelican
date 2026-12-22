import type { AuthSession } from "../../types";
import { useCharacters } from "../../hooks/useCharacters";
import { SectionIntro } from "../ui/SectionIntro";
import { AccountFactsCard } from "../account/AccountFactsCard";
import { CharacterListCard } from "../account/CharacterListCard";

interface AccountSectionProps {
  session: AuthSession;
  apiUrl: string;
  onLogout: () => void;
}

/** Sección de cuenta: credenciales y personajes asociados. */
export function AccountSection({ session, apiUrl, onLogout }: AccountSectionProps) {
  const { characters, loading, error, reload } = useCharacters(apiUrl, session.token);
  return (
    <div className="section-stack">
      <SectionIntro
        eyebrow="Cuenta del servidor"
        title="Tu espacio en el reino"
        description="Estos son los datos de tu cuenta y los personajes que el servidor tiene asociados a ella."
      />
      <div className="two-column-grid account-grid">
        <AccountFactsCard session={session} onLogout={onLogout} />
        <CharacterListCard characters={characters} loading={loading} error={error} onReload={() => void reload()} />
      </div>
    </div>
  );
}
