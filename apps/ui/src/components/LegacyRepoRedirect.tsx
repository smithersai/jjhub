import { useNavigate, useParams } from '@solidjs/router';

/** Redirect legacy /repo/:repo/* routes to /:owner/:repo/* using a fallback owner from env. */
export default function LegacyRepoRedirect() {
    // Vite injects an empty string when PUBLIC_REPO_OWNER is unset.
    const fallbackOwner = import.meta.env.PUBLIC_REPO_OWNER || "~";
    const navigate = useNavigate();
    const params = useParams<{ repo: string }>();
    const pathname = typeof window !== "undefined" ? window.location.pathname : "";
    const segments = pathname.split("/").filter(Boolean);
    // segments[0] === "repo", segments[1] === repoName, rest is sub-path
    const repoName = params.repo || segments[1] || "";
    const rest = segments.slice(2).join("/");
    const target = `/${fallbackOwner}/${repoName}${rest ? `/${rest}` : ""}`;
    navigate(target, { replace: true });
    return null;
}
