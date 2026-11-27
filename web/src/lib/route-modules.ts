import type { NavigationToolSlug } from "@/constant/navigation-tools";

function cached<T>(loader: () => Promise<T>) {
    let request: Promise<T> | undefined;
    return () => {
        request ??= loader().catch((error) => {
            request = undefined;
            throw error;
        });
        return request;
    };
}

export const routeModules = {
    autocutEditor: cached(() => import("@/pages/autocut/editor")),
    autocut: cached(() => import("@/pages/autocut")),
    knowledge: cached(() => import("@/pages/knowledge")),
    assets: cached(() => import("@/pages/assets")),
    auth: cached(() => import("@/pages/auth")),
    canvas: cached(() => import("@/pages/canvas")),
    canvasProject: cached(() => import("@/pages/canvas/project")),
    director: cached(() => import("@/pages/director")),
    "director-desk": cached(() => import("@/pages/director-desk")),
    config: cached(() => import("@/pages/config")),
    credits: cached(() => import("@/pages/credits")),
    home: cached(() => import("@/pages/home")),
    image: cached(() => import("@/pages/image")),
    notFound: cached(() => import("@/pages/not-found")),
    operations: cached(() => import("@/pages/operations")),
    prompts: cached(() => import("@/pages/prompts")),
    recommend: cached(() => import("@/pages/recommend")),
    text: cached(() => import("@/pages/text")),
    video: cached(() => import("@/pages/video")),
    workspaceEntry: cached(() => import("@/pages/workspace-entry")),
    "pose-costume": cached(() => import("@/pages/workspace-entry")),
    admin: cached(() => import("@/pages/admin")),
};

export function preloadNavigationRoute(slug: NavigationToolSlug) {
    return routeModules[slug]();
}
