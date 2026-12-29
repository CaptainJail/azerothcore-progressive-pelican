import type { ReactNode } from "react";

export interface StepItem {
  title: string;
  text: string;
  action?: ReactNode;
}

interface StepsPathProps {
  steps: StepItem[];
}

/** Camino de pasos conectados, como `.home-path` del launcher. */
export function StepsPath({ steps }: StepsPathProps) {
  return (
    <ol className="steps-path">
      {steps.map((step, index) => (
        <li className="steps-path-item" key={step.title}>
          <span className="steps-path-mark" aria-hidden="true">{index + 1}</span>
          <div className="steps-path-copy">
            <h3>{step.title}</h3>
            <p>{step.text}</p>
            {step.action}
          </div>
        </li>
      ))}
    </ol>
  );
}
