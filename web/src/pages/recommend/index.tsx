import { ArrowRight, AudioLines, Blocks, FileText, Image as ImageIcon, Maximize2, MessageSquareText, Music, Presentation, ShoppingBag, Sparkles, Video } from "lucide-react";
import { useState } from "react";
import { Button, Empty } from "antd";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { PPT_TEMPLATE, TEMPLATE_CATEGORIES, templatesOf, type TemplateCategoryId, type TemplateIcon, type TemplateItem } from "@/constant/template-gallery";
import { useCopyText } from "@/hooks/use-copy-text";
import { cn } from "@/lib/utils";

const icons: Record<TemplateIcon, typeof Sparkles> = {
    image: ImageIcon,
    video: Video,
    audio: AudioLines,
    text: MessageSquareText,
    doc: FileText,
    commerce: ShoppingBag,
    app: Blocks,
    music: Music,
    canvas: Maximize2,
    sparkles: Sparkles,
};

const covers: Record<TemplateIcon, string> = {
    image: "from-rose-100 via-orange-50 to-amber-100 text-rose-900/70 dark:from-rose-500/20 dark:via-orange-500/10 dark:to-amber-500/20 dark:text-rose-100/80",
    video: "from-sky-100 via-blue-50 to-indigo-100 text-sky-900/70 dark:from-sky-500/20 dark:via-blue-500/10 dark:to-indigo-500/20 dark:text-sky-100/80",
    audio: "from-cyan-100 via-teal-50 to-emerald-100 text-cyan-900/70 dark:from-cyan-500/20 dark:via-teal-500/10 dark:to-emerald-500/20 dark:text-cyan-100/80",
    text: "from-stone-100 via-stone-50 to-stone-200 text-stone-700 dark:from-stone-500/20 dark:via-stone-500/10 dark:to-stone-400/20 dark:text-stone-200",
    doc: "from-emerald-100 via-teal-50 to-lime-100 text-emerald-900/70 dark:from-emerald-500/20 dark:via-teal-500/10 dark:to-lime-500/20 dark:text-emerald-100/80",
    commerce: "from-amber-100 via-yellow-50 to-orange-100 text-amber-900/70 dark:from-amber-500/20 dark:via-yellow-500/10 dark:to-orange-500/20 dark:text-amber-100/80",
    app: "from-violet-100 via-purple-50 to-fuchsia-100 text-violet-900/70 dark:from-violet-500/20 dark:via-purple-500/10 dark:to-fuchsia-500/20 dark:text-violet-100/80",
    music: "from-indigo-100 via-purple-50 to-pink-100 text-indigo-900/70 dark:from-indigo-500/20 dark:via-purple-500/10 dark:to-pink-500/20 dark:text-indigo-100/80",
    canvas: "from-fuchsia-100 via-pink-50 to-rose-100 text-fuchsia-900/70 dark:from-fuchsia-500/20 dark:via-pink-500/10 dark:to-rose-500/20 dark:text-fuchsia-100/80",
    sparkles: "from-slate-100 via-stone-50 to-stone-200 text-slate-700 dark:from-slate-500/20 dark:via-stone-500/10 dark:to-stone-400/20 dark:text-slate-200",
};

export default function RecommendPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const copyText = useCopyText();
    const [category, setCategory] = useState<TemplateCategoryId>("featured");
    const items = templatesOf(category);

    const applyTemplate = (item: TemplateItem) => {
        if (item.target === "copy") {
            copyText(item.prompt, t("recommend.promptCopied"));
            return;
        }
        const state = { workbenchPrompt: item.prompt };
        if (item.target === "canvas") navigate("/canvas?mode=new", { state });
        else navigate(`/${item.target}`, { state });
    };

    return (
        <main className="h-full overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] text-stone-950 [background-size:16px_16px] dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)] dark:text-stone-100">
            <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:py-8">
                <h1 className="sr-only">{t("recommend.title")}</h1>

                <section className="grid gap-3 sm:grid-cols-2">
                    <button
                        type="button"
                        onClick={() => applyTemplate(PPT_TEMPLATE)}
                        className="group flex items-center gap-4 rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-stone-300 hover:shadow-sm dark:border-stone-800 dark:bg-stone-900 dark:hover:border-stone-700"
                    >
                        <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-stone-200 bg-stone-50 text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200">
                            <Presentation className="size-5" strokeWidth={1.6} />
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">{t("recommend.entries.ppt.title")}</span>
                            <span className="mt-0.5 block truncate text-xs text-stone-500 dark:text-stone-400">{t("recommend.entries.ppt.description")}</span>
                        </span>
                        <ArrowRight className="size-4 shrink-0 text-stone-300 transition group-hover:translate-x-0.5 group-hover:text-stone-500 dark:text-stone-600" />
                    </button>
                    <button
                        type="button"
                        onClick={() => navigate("/canvas?mode=recent")}
                        className="group flex items-center gap-4 rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-stone-300 hover:shadow-sm dark:border-stone-800 dark:bg-stone-900 dark:hover:border-stone-700"
                    >
                        <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-stone-200 bg-stone-50 text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200">
                            <Maximize2 className="size-5" strokeWidth={1.6} />
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">{t("recommend.entries.canvas.title")}</span>
                            <span className="mt-0.5 block truncate text-xs text-stone-500 dark:text-stone-400">{t("recommend.entries.canvas.description")}</span>
                        </span>
                        <ArrowRight className="size-4 shrink-0 text-stone-300 transition group-hover:translate-x-0.5 group-hover:text-stone-500 dark:text-stone-600" />
                    </button>
                </section>

                <div role="tablist" aria-label={t("recommend.title")} className="thin-scrollbar -mx-1 mt-6 flex gap-2 overflow-x-auto px-1 py-1">
                    {TEMPLATE_CATEGORIES.map((id) => {
                        const active = id === category;
                        return (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setCategory(id)}
                                className={cn(
                                    "shrink-0 rounded-full border px-4 py-1.5 text-sm transition",
                                    active
                                        ? "border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-900"
                                        : "border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900 dark:border-stone-800 dark:bg-stone-900 dark:text-stone-300 dark:hover:border-stone-700 dark:hover:text-stone-100",
                                )}
                            >
                                {t(`recommend.categories.${id}`)}
                            </button>
                        );
                    })}
                </div>

                {items.length ? (
                    <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                        {items.map((item) => {
                            const Icon = icons[item.icon];
                            return (
                                <article key={item.id} className="flex items-start gap-3.5 rounded-2xl border border-stone-200 bg-white p-3 transition hover:border-stone-300 hover:shadow-sm dark:border-stone-800 dark:bg-stone-900 dark:hover:border-stone-700">
                                    <span className={cn("grid size-20 shrink-0 place-items-center rounded-xl bg-gradient-to-br sm:size-24", covers[item.icon])} aria-hidden="true">
                                        <Icon className="size-6" strokeWidth={1.5} />
                                    </span>
                                    <div className="min-w-0 flex-1 py-0.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <h2 className="line-clamp-1 text-[15px] font-medium text-stone-900 dark:text-stone-100">{item.title}</h2>
                                            <Button size="small" shape="round" className="shrink-0" aria-label={t("recommend.useTemplate", { title: item.title })} onClick={() => applyTemplate(item)}>
                                                {t("recommend.use")}
                                            </Button>
                                        </div>
                                        <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-stone-500 dark:text-stone-400">{item.description}</p>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                ) : (
                    <div className="mt-16 grid place-items-center">
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("recommend.empty")} />
                    </div>
                )}
            </div>
        </main>
    );
}
