import { Link } from "react-router-dom";
import { SectionIntro } from "./ui/SectionIntro";
import { StepsPath } from "./ui/StepsPath";

const steps = [
  {
    title: "Descarga el launcher",
    text: "Instala el lanzador para Windows. Detecta tu cliente 3.3.5a y aplica los parches del reino por ti.",
    action: <Link className="text-link" to="/descargar">Descargar ahora</Link>,
  },
  {
    title: "Crea tu cuenta",
    text: "Regístrate gratis con un usuario y una contraseña. La misma cuenta sirve para el launcher, la web y el juego.",
    action: <Link className="text-link" to="/cuenta">Crear cuenta</Link>,
  },
  {
    title: "Entra al reino",
    text: "Elige la carpeta de tu World of Warcraft 3.3.5a en el launcher y pulsa Jugar. El realmlist se configura solo.",
    action: null,
  },
];

export function HowToPlay() {
  return (
    <section className="section" aria-labelledby="how-title">
      <SectionIntro eyebrow="Cómo empezar" title="Tres pasos y dentro" description="Sin instaladores raros ni configuraciones manuales: el launcher lo deja listo." />
      <StepsPath steps={steps} />
    </section>
  );
}
