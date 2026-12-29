const steps = [
  {
    title: "Descarga el launcher",
    text: "Instala el lanzador de Forge of Azeroth para Windows. Detecta tu cliente 3.3.5a y aplica los parches del reino por ti.",
    cta: { to: "/descargar", label: "Descargar ahora" },
  },
  {
    title: "Crea tu cuenta",
    text: "Regístrate gratis con un usuario y una contraseña. La misma cuenta sirve para el launcher, la web y el juego.",
    cta: { to: "/cuenta", label: "Crear cuenta" },
  },
  {
    title: "Entra al reino",
    text: "Elige la carpeta de tu World of Warcraft 3.3.5a en el launcher y pulsa Jugar. El realmlist se configura solo.",
    cta: null,
  },
];

export function HowToPlay() {
  return (
    <section className="section" aria-labelledby="how-title">
      <p className="eyebrow">Cómo empezar</p>
      <h2 id="how-title">Tres pasos y dentro</h2>
      <ol className="steps-grid">
        {steps.map((step, index) => (
          <li className="step-card" key={step.title}>
            <span className="step-number" aria-hidden="true">{index + 1}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
            {step.cta && <a className="text-link" href={step.cta.to}>{step.cta.label}</a>}
          </li>
        ))}
      </ol>
    </section>
  );
}
