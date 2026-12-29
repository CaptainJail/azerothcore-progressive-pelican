import { SERVER_NAME } from "../constants";

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand-logo${small ? " brand-logo-small" : ""}`}>
      <img src="/branding/logo-mark.svg" alt="" width={small ? 26 : 38} height={small ? 26 : 38} />
      <span className="brand-wordmark">{SERVER_NAME}</span>
    </span>
  );
}
