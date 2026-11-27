import { useAutoCutBridge } from "@/pages/canvas/hooks/use-autocut-bridge";
import { registerAutoCutNode } from "@/components/canvas/nodes/autocut-node";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { useBlocker, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Group, Video, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { requestEdit, requestGeneration, requestImageQuestion } from "@/services/api/image";
import { requestAudioGeneration, storeGeneratedAudio } from "@/services/api/audio";
import { createVideoGenerationTask, storeGeneratedVideo, waitForVideoGenerationTask } from "@/services/api/video";
import { getManagedJob, retryManagedJob, waitForManagedJob, subscribeProjectJobEvents, type ManagedJobEvent } from "@/services/api/jobs";
import { createCanvasDraft, type CanvasDraft } from "@/services/api/canvas";
import { currentVersion, getCloudAssetDownloadUrl, invalidateCloudAssetDownloadUrls, uploadCloudAsset } from "@/services/api/assets";
import { useDownloadMedia } from "@/hooks/use-download-media";
import { useGenerationRiskConfirmation } from "@/hooks/use-generation-risk-confirmation";
import { defaultConfig, useConfigStore, useEffectiveConfig, withLocalProxy, isServerManagedConfig } from "@/stores/use-config-store";
import { uploadImage } from "@/services/image-storage";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile, type UploadedFile } from "@/services/file-storage";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { useAssetStore } from "@/stores/use-asset-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { cropDataUrl, splitDataUrl, upscaleDataUrl } from "@/lib/canvas/canvas-image-data";
import { fitNodeSize, nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { captureVideoFrame, type VideoFramePosition } from "@/lib/canvas/canvas-video-frame";
import { App, Button, Modal } from "antd";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "@/constant/canvas";
import { ActiveConnectionPath, ConnectionPath } from "@/components/canvas/canvas-connections";
import { CanvasConfigComposer } from "@/components/canvas/canvas-config-composer";
import { CanvasConfigNodePanel } from "@/components/canvas/canvas-config-node-panel";
import { CanvasNodeContextMenu } from "@/components/canvas/canvas-context-menu";
import { CanvasNodeAngleDialog, type CanvasImageAngleParams } from "@/components/canvas/canvas-node-angle-dialog";
import { CameraMotionEditor } from "@/components/canvas/camera-motion-editor";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "@/components/canvas/canvas-node-mask-edit-dialog";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "@/components/canvas/canvas-node-split-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { buildNodeGenerationContext, buildNodeGenerationInputs, buildNodeResponseMessages, hasVideoExtensionReference, hydrateNodeGenerationContext, type NodeGenerationInput, type VideoReferencePurpose } from "@/components/canvas/canvas-node-generation";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "@/components/canvas/canvas-node-hover-toolbar";
import { CanvasSelectionToolbar } from "@/components/canvas/canvas-selection-toolbar";
import { CanvasInspector } from "@/components/canvas/canvas-inspector";
import { InfiniteCanvas } from "@/components/canvas/infinite-canvas";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import { CanvasNode } from "@/components/canvas/canvas-node";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import { DepthMotionDialog } from "@/pages/video/components/depth-motion-dialog";
import { CanvasToolbar } from "@/components/canvas/canvas-toolbar";
import { CanvasMobileToolbar } from "@/components/canvas/canvas-mobile-toolbar";
import { AssetPickerModal, CANVAS_ASSET_DRAG_TYPE, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasSidePanel } from "@/components/canvas/canvas-side-panel";
import { CanvasZoomControls } from "@/components/canvas/canvas-zoom-controls";
import { CANVAS_MOBILE_QUERY, useCanvasMobileMode } from "@/components/canvas/use-canvas-mobile-mode";
import { useAgentStore } from "@/stores/use-agent-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAgentBridge } from "@/pages/canvas/hooks/use-agent-bridge";
import { usePluginHost } from "@/pages/canvas/hooks/use-plugin-host";
import { useCloudCanvasPersistence } from "@/pages/canvas/hooks/use-cloud-canvas-persistence";
import {mergeHydratedNodes,preserveCanvasCenter} from "@/lib/canvas/native-agent-view";
import { useNativeAgentBridge } from "@/pages/canvas/hooks/use-native-agent-bridge";
import { buildNodeMentionReferences, getGroupResourceNodes, getGenerationResourceNodes, isCanvasReferenceNode, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { applyNodeConfigPatch, audioMetadata, buildAudioGenerationMetadata, buildImageGenerationMetadata, createCanvasNode, imageMetadata, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import {
    applyGroupSelection,
    applyUngroupSelection,
    canGroupSelectedNodes,
    canUngroupSelectedNodes,
    collectGroupMemberNodes,
    findContainingGroupId,
    findGroupDropTarget,
    getConnectionTargetAnchor,
    getGroupWrapRect,
    normalizeConnection,
    snapNodesIntoGroup,
} from "@/lib/canvas/canvas-node-geometry";
import {
    audioExtension,
    buildAngleLabel,
    buildAnglePrompt,
    buildGenerationConfig,
    findRetrySourceNode,
    generationReferenceUrls,
    getGenerationCount,
    getInputSummary,
    hasResumableVideoTask,
    hydrateAssistantImages,
    hydrateCanvasImages,
    prepareCanvasMediaPlaceholders,
    imageExtension,
    isAudioFile,
    isGenerationCanceled,
    resetInterruptedGeneration,
    resolveMetadataReferences,
    sourceNodeReferenceImages,
} from "@/lib/canvas/canvas-generation-helpers";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType, useNodeRegistryVersion } from "@/lib/canvas/node-registry";
import { copyCanvasNodeMetadata } from "@/lib/canvas/canvas-copy-metadata";
import { matchesCanvasJob, failVideoResult } from "@/lib/canvas/canvas-job-state";
import { registerBuiltinNodes } from "@/components/canvas/nodes/builtin-nodes";
import { registerKnowledgeNodes } from "@/components/canvas/nodes/knowledge-node";
import { knowledgeDragType, referenceSummary, type KnowledgeReference } from "@/services/api/knowledge-canvas";
import { registerDramaNodes } from "@/components/canvas/nodes/drama-nodes";
import { registerCameraMotionNode } from "@/components/canvas/nodes/camera-motion-node";
import { registerPoseCostumeNode } from "@/components/canvas/nodes/pose-costume-node";
import { POSE_COSTUME_NODE_TYPE } from "@/lib/canvas/pose-costume";
import { CAMERA_MOTION_NODE_TYPE } from "@/lib/canvas/camera-motion";
import { buildNodeContext } from "@/lib/canvas/plugin-node-context";
import { buildDramaTemplate } from "@/lib/drama/drama-template";
import { downstreamDramaNodeIds, dramaExecutionOrder } from "@/lib/drama/drama-runtime";
import {
    alignCanvasNodes,
    autoLayoutCanvasNodes,
    distributeCanvasNodes,
    inferConnectionResourceType,
    inferConnectionRole,
    isConnectionRoleCompatible,
    snapCanvasNodes,
    type CanvasAlignMode,
    type CanvasAlignmentGuides,
    type CanvasDistributeAxis,
} from "@/lib/canvas/canvas-productivity";
import { CanvasPluginManagerModal } from "@/components/canvas/canvas-plugin-manager-modal";
import { CanvasRefreshShell } from "@/components/canvas/canvas-refresh-shell";
import { CanvasTopBar } from "@/components/canvas/canvas-top-bar";
import { useAuth } from "@/components/auth/auth-context";
import { CODEX_AGENT_ENABLED } from "@/constant/env";
import { ConnectionCreateMenu, NodeCreateMenu, type PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import {
    CanvasNodeType,
    type CanvasAssistantImage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeImage,
    type CanvasNodeText,
    type CanvasNodeMetadata,
    type CanvasNodeTypeId,
    type ConnectionHandle,
    type ContextMenuState,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "@/types/canvas";
import type { CameraMotionEditorResult } from "@/types/camera-motion";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";
import { selectedVideoModel, updateVideoModelParameter, videoParameter } from "@/lib/video-model-capabilities";
import type { DepthVideoResult } from "@/lib/depth-motion/generate-depth-video";

// Register built-in nodes in the shared registry once when the module loads.
registerBuiltinNodes();
registerKnowledgeNodes();
registerDramaNodes();
registerAutoCutNode();
registerCameraMotionNode();
registerPoseCostumeNode();

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

type CanvasGenerationRequest = {
    targetNodeId: string;
    originNodeId: string;
    runningNodeId: string;
    controller: AbortController;
};

const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
// Stable empty reference array prevents `... || []` from invalidating CanvasNode's React.memo on every render.
const EMPTY_REFERENCES: CanvasResourceReference[] = [];
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;

function visibleJobProgress(event: ManagedJobEvent) {
    if (event.type !== "job.downloading") return event.progress;
    const downloaded = event.data?.downloadedBytes;
    const total = event.data?.totalBytes;
    if (typeof downloaded !== "number" || typeof total !== "number" || total <= 0) return undefined;
    return Math.max(0, Math.min(100, (downloaded / total) * 100));
}

function applyGeneratedVideo(item: CanvasNodeData, video: UploadedFile, extra: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    const videoSize = fitNodeSize(video.width || item.width, video.height || item.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
    return {
        ...item,
        width: videoSize.width,
        height: videoSize.height,
        position: { x: item.position.x + item.width / 2 - videoSize.width / 2, y: item.position.y + item.height / 2 - videoSize.height / 2 },
        metadata: { ...item.metadata, ...videoMetadata(video), ...extra },
    };
}

async function storeGeneratedImage(image: Pick<ReferenceImage, "dataUrl" | "assetId" | "assetVersionId" | "generationJobId">, signal?: AbortSignal) {
    return {
        ...(await uploadImage(image.dataUrl, { signal, allowEphemeralOnCacheFailure: Boolean(image.assetVersionId) })),
        assetId: image.assetId,
        assetVersionId: image.assetVersionId,
        generationJobId: image.generationJobId,
    };
}

export default function CanvasPage() {
    const [mounted, setMounted] = useState(false);
    const { id = "" } = useParams<{ id: string }>();

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) return <CanvasRefreshShell />;

    return <InfiniteCanvasPage key={id} projectId={id} />;
}

function supportedReferenceDuration(definition: ReturnType<typeof videoParameter>, requestedSeconds: number) {
    const options = (definition?.options || [])
        .map(Number)
        .filter((value) => Number.isFinite(value) && value > 0)
        .sort((left, right) => left - right);
    let seconds = requestedSeconds;
    if (options.length) {
        seconds = options.reduce(
            (closest, value) => (Math.abs(value - requestedSeconds) < Math.abs(closest - requestedSeconds) || (Math.abs(value - requestedSeconds) === Math.abs(closest - requestedSeconds) && value > closest) ? value : closest),
            options[0],
        );
    } else {
        const min = Number.isFinite(definition?.min) ? Number(definition?.min) : 1;
        const max = Number.isFinite(definition?.max) ? Number(definition?.max) : requestedSeconds;
        const step = Number.isFinite(definition?.step) && Number(definition?.step) > 0 ? Number(definition?.step) : 1;
        const clamped = Math.max(min, Math.min(max, requestedSeconds));
        seconds = min + Math.round((clamped - min) / step) * step;
        seconds = Math.max(min, Math.min(max, seconds));
    }
    const value = String(Number(seconds.toFixed(3)));
    return { value, adjusted: Number(value) !== requestedSeconds };
}

function InfiniteCanvasPage({ projectId }: { projectId: string }) {
    const { message } = App.useApp();
    const downloadMedia = useDownloadMedia();
    const confirmGenerationRisk = useGenerationRiskConfirmation();
    const { logout } = useAuth();
    const { t } = useTranslation();
    // Subscribe to the registry version so plugin registration changes rerender the canvas.
    const nodeRegistryVersion = useNodeRegistryVersion((state) => state.version);
    const navigate = useNavigate();
    const location = useLocation();
    const [searchParams] = useSearchParams();
    const localAgentConnected = useAgentStore((state) => state.connected);
    const localAgentActivity = useAgentStore((state) => state.activity);
    const localAgentEnabled = useAgentStore((state) => state.enabled);
    const fragmentBootstrap = useAgentStore((state) => state.fragmentBootstrap);
    const agentPanelOpen = useAgentStore((state) => state.panelOpen);
    const toggleAgentPanel = useAgentStore((state) => state.togglePanel);
    const openAgentPanel = useAgentStore((state) => state.openPanel);
    const closeAgentPanel = useAgentStore((state) => state.closePanel);
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const didInitialCenterRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const nodeDraggingRef = useRef(false);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        lastDx: number;
        lastDy: number;
        initialSelectedNodes: { id: string; x: number; y: number }[];
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        lastDx: 0,
        lastDy: 0,
        initialSelectedNodes: [],
    });

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    const currentProject = useCanvasStore((state) => state.projects.find((project) => project.id === projectId));
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mobileMode = useCanvasMobileMode();
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("pan");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [pluginManagerOpen, setPluginManagerOpen] = useState(false);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [cameraMotionSourceNodeId, setCameraMotionSourceNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [previewImageId, setPreviewImageId] = useState<string | null>(null);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [expandedBatchNodeIds, setExpandedBatchNodeIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
    const [referencePickerNodeId, setReferencePickerNodeId] = useState<string | null>(null);
    const [reconnectingConnectionId, setReconnectingConnectionId] = useState<string | null>(null);
    const [focusMode, setFocusMode] = useState(false);
    const [performanceMode, setPerformanceMode] = useState(false);
    const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
    const [alignmentGuides, setAlignmentGuides] = useState<CanvasAlignmentGuides>({});
    const [dramaRunning, setDramaRunning] = useState(false);
    const [depthMotionContext, setDepthMotionContext] = useState<{ targetNodeId: string; sourceNodeId: string; sourceFile: File } | null>(null);

    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const desktopViewportRef = useRef(viewport);
    const previousMobileModeRef = useRef(mobileMode);
    const restoreDesktopAgentPanelRef = useRef(false);
    const focusAnimRef = useRef<number | null>(null);
    const focusAnimGenerationRef = useRef(0);
    const generateNodeRef = useRef<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => Promise<void>) | null>(null);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const generationRequestsRef = useRef(new Map<string, CanvasGenerationRequest>());
    const videoPollIdsRef = useRef(new Set<string>());
    const insertAssetAtRef = useRef<((payload: InsertAssetPayload, position?: Position) => void) | null>(null);
    const handoffInsertedRef = useRef(false);
    const canvasApplyVersionRef = useRef(0);
    const canvasHydrationAbortRef = useRef<AbortController | null>(null);

    const programmaticViewportRef=useRef<ViewportTransform|null>(null);
    const canvasSizeRef=useRef({width:0,height:0});
    const applyPersistedCanvas = useCallback(
        (draft: CanvasDraft,options?:{preserveViewport?:boolean}) => {
            const appliedView=options?.preserveViewport?{...viewportRef.current}:draft.viewport;
            if(options?.preserveViewport)programmaticViewportRef.current=appliedView;
            const applyVersion = ++canvasApplyVersionRef.current;
            canvasHydrationAbortRef.current?.abort();
            const hydrationController = new AbortController();
            canvasHydrationAbortRef.current = hydrationController;
            const baseNodes = resetInterruptedGeneration(draft.nodes);
            const placeholderNodes = prepareCanvasMediaPlaceholders(baseNodes);
            nodesRef.current = placeholderNodes;
            connectionsRef.current = draft.edges;
            viewportRef.current = appliedView;
            desktopViewportRef.current = appliedView;
            setNodes(placeholderNodes);
            setConnections(draft.edges);
            setBackgroundMode(draft.settings.backgroundMode);
            setShowImageInfo(draft.settings.showImageInfo);
            setViewport(appliedView);
            updateProject(projectId, {
                nodes: placeholderNodes,
                connections: draft.edges,
                backgroundMode: draft.settings.backgroundMode,
                showImageInfo: draft.settings.showImageInfo,
                viewport: appliedView,
            });
            historyRef.current = { past: [], future: [] };
            setHistoryState({ canUndo: false, canRedo: false });
            void hydrateCanvasImages(baseNodes, hydrationController.signal)
                .then((restoredNodes) => {
                    if (canvasApplyVersionRef.current !== applyVersion) return;
                    const merged=mergeHydratedNodes(nodesRef.current,placeholderNodes,restoredNodes);
                    nodesRef.current = merged;
                    if (lastHistoryRef.current) lastHistoryRef.current = { ...lastHistoryRef.current, nodes: mergeHydratedNodes(lastHistoryRef.current.nodes,placeholderNodes,restoredNodes) };
                    setNodes(merged);
                    updateProject(projectId, {nodes:merged});
                })
                .catch(() => {
                    // Placeholders remain usable when a media URL cannot be refreshed.
                });
            return {...draft,nodes:placeholderNodes,viewport:appliedView};
        },
        [projectId, updateProject],
    );
    const revealCachedCanvas = useCallback(() => setProjectLoaded(true), []);
    const canvasPersistence = useCloudCanvasPersistence(projectId, applyPersistedCanvas, revealCachedCanvas);
    const navigationBlocker = useBlocker(({ currentLocation, nextLocation }) => canvasPersistence.hasUnsavedChanges && !(currentLocation.pathname === nextLocation.pathname && new URLSearchParams(nextLocation.search).get("open") === "pose-costume"));
    const [savingBeforeLeave, setSavingBeforeLeave] = useState(false);
    const [logoutPending, setLogoutPending] = useState(false);

    useEffect(() => {
        return () => {
            canvasApplyVersionRef.current += 1;
            canvasHydrationAbortRef.current?.abort();
        };
    }, []);

    useEffect(() => {
        if (!canvasPersistence.hasUnsavedChanges && canvasPersistence.status !== "saving") return;
        const confirmBrowserExit = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", confirmBrowserExit);
        return () => window.removeEventListener("beforeunload", confirmBrowserExit);
    }, [canvasPersistence.hasUnsavedChanges, canvasPersistence.status]);

    const saveCanvasNow = useCallback(async () => {
        const saved = await canvasPersistence.saveNow();
        if (saved) message.success("画布已保存");
        else message.error("画布保存失败，请稍后重试");
        return saved;
    }, [canvasPersistence.saveNow, message]);

    const saveCanvasBeforeGeneration = useCallback(async () => {
        const saved = await canvasPersistence.saveDraftNow(createCanvasDraft(nodesRef.current, connectionsRef.current, mobileMode ? desktopViewportRef.current : viewportRef.current, { backgroundMode, showImageInfo }));
        if (!saved) message.error("画布保存失败，暂时无法开始生成");
        return saved;
    }, [backgroundMode, canvasPersistence.saveDraftNow, message, mobileMode, showImageInfo]);

    const discardLocalCanvasChanges = useCallback(() => {
        const lastSuccessful = canvasPersistence.discardPendingChanges();
        if (!lastSuccessful) return;
        updateProject(projectId, {
            nodes: lastSuccessful.nodes,
            connections: lastSuccessful.edges,
            backgroundMode: lastSuccessful.settings.backgroundMode,
            showImageInfo: lastSuccessful.settings.showImageInfo,
            viewport: lastSuccessful.viewport,
        });
    }, [canvasPersistence.discardPendingChanges, projectId, updateProject]);

    const finishLogout = useCallback(async () => {
        await logout();
        navigate("/login", { replace: true });
    }, [logout, navigate]);

    const requestLogout = useCallback(() => {
        if (canvasPersistence.hasUnsavedChanges || canvasPersistence.status === "saving") setLogoutPending(true);
        else void finishLogout();
    }, [canvasPersistence.hasUnsavedChanges, canvasPersistence.status, finishLogout]);

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        }),
        [activeChatId, backgroundMode, chatSessions, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const startGenerationRequest = useCallback((targetNodeId: string, originNodeId: string, runningId = originNodeId, controller = new AbortController()) => {
        const previous = generationRequestsRef.current.get(targetNodeId);
        if (previous?.controller !== controller) previous?.controller.abort();
        generationRequestsRef.current.set(targetNodeId, { targetNodeId, originNodeId, runningNodeId: runningId, controller });
        return controller;
    }, []);

    const finishGenerationRequest = useCallback((targetNodeId: string, controller: AbortController) => {
        const request = generationRequestsRef.current.get(targetNodeId);
        if (request?.controller === controller) generationRequestsRef.current.delete(targetNodeId);
    }, []);

    const completeVideoNodeTask = useCallback(
        async (
            nodeId: string,
            config: Parameters<typeof buildGenerationConfig>[0],
            prompt: string,
            images: Parameters<typeof createVideoGenerationTask>[2],
            signal: AbortSignal,
            extra: CanvasNodeData["metadata"] = {},
            videos: ReferenceVideo[] = [],
            audios: ReferenceAudio[] = [],
            jobNodeId = nodeId,
        ) => {
            const task = await createVideoGenerationTask(config, prompt, images, { signal, videos, audios, projectId, nodeId: jobNodeId });
            if (task.provider !== "plugin") {
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === nodeId ? { ...item, metadata: { ...item.metadata, videoTaskId: task.id, videoTaskProvider: task.provider === "managed" ? "managed" : task.provider === "gemini" ? "gemini" : "openai", model: config.model } } : item,
                    ),
                );
            }
            const result = await waitForVideoGenerationTask(config, task, { signal });
            const video = await storeGeneratedVideo(result);
            setNodes((prev) =>
                prev.map((item) =>
                    item.id === nodeId
                        ? applyGeneratedVideo(item, video, {
                              prompt,
                              model: config.model,
                              ...extra,
                              assetId: result.assetId,
                              assetVersionId: result.assetVersionId,
                          })
                        : item,
                ),
            );
        },
        [projectId],
    );

    const pollVideoNodeTask = useCallback(
        async (node: CanvasNodeData, silent = false) => {
            const taskId = node.metadata?.videoTaskId;
            if (!taskId || node.metadata?.content || generationRequestsRef.current.has(node.id) || videoPollIdsRef.current.has(node.id)) return;
            videoPollIdsRef.current.add(node.id);
            let controller: AbortController | undefined;
            try {
                const generationConfig = buildGenerationConfig(effectiveConfig, node, "video");
                if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                    if (silent) {
                        setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: t("workbench.configFirst") } } : item)));
                        return;
                    }
                    openConfigDialog(true);
                    return;
                }
                setRunningNodeId(node.id);
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : item)));
                controller = startGenerationRequest(node.id, node.id, node.id);
                const result = await waitForVideoGenerationTask(
                    generationConfig,
                    { id: taskId, provider: node.metadata?.videoTaskProvider === "managed" ? "managed" : node.metadata?.videoTaskProvider === "gemini" ? "gemini" : "openai", model: generationConfig.model },
                    { signal: controller.signal },
                );
                const video = await storeGeneratedVideo(result);
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? applyGeneratedVideo(item, video, {
                                  prompt: item.metadata?.prompt,
                                  model: generationConfig.model,
                                  size: generationConfig.size,
                                  seconds: generationConfig.videoSeconds,
                                  vquality: generationConfig.vquality,
                                  generateAudio: generationConfig.videoGenerateAudio,
                                  watermark: generationConfig.videoWatermark,
                                  videoMode: generationConfig.videoMode,
                                  videoModelParameters: generationConfig.videoModelParameters,
                                  assetId: result.assetId,
                                  assetVersionId: result.assetVersionId,
                              })
                            : item,
                    ),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      errorDetails: item.metadata?.content ? undefined : errorDetails,
                                  },
                              }
                            : item,
                    ),
                );
            } finally {
                videoPollIdsRef.current.delete(node.id);
                if (controller) {
                    finishGenerationRequest(node.id, controller);
                    setRunningNodeId((current) => (current === node.id ? null : current));
                }
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, startGenerationRequest, t],
    );

    useEffect(
        () =>
            subscribeProjectJobEvents(projectId, (event) => {
                if (!event.nodeId) return;
                setNodes((previous) =>
                    previous.map((node) =>
                        matchesCanvasJob(node, event) && node.type !== POSE_COSTUME_NODE_TYPE
                            ? {
                                  ...node,
                                  metadata: {
                                      ...node.metadata,
                                      ...(node.type === CanvasNodeType.Video ? { videoTaskId: event.jobId, videoTaskProvider: "managed" as const } : {}),
                                      status:
                                          event.status === "completed" && node.metadata?.content
                                              ? NODE_STATUS_SUCCESS
                                              : event.status === "failed" || event.status === "cancelled" || event.status === "payment_required"
                                                ? NODE_STATUS_ERROR
                                                : NODE_STATUS_LOADING,
                                      errorDetails: event.status === "failed" || event.status === "payment_required" ? event.message : undefined,
                                      jobStatusMessage: event.status === "completed" ? undefined : event.message,
                                      jobProgress: event.status === "completed" ? undefined : visibleJobProgress(event),
                                  },
                              }
                            : node,
                    ),
                );
                if (event.status === "completed") {
                    const node = nodesRef.current.find((item) => item.id === event.nodeId);
                    if (node && node.type !== POSE_COSTUME_NODE_TYPE) void pollVideoNodeTask(node, true);
                }
            }),
        [pollVideoNodeTask, projectId],
    );

    useEffect(() => {
        if (!hydrated) return;
        setProjectLoaded(false);
        const project = openProject(projectId);
        if (!project) {
            navigate("/canvas", { replace: true });
            return;
        }

        const restore = async () => {
            const storedSessions = project.chatSessions || [];
            setChatSessions(storedSessions);
            setActiveChatId(project.activeChatId || null);
            const sanitizedDraft = createCanvasDraft(project.nodes, project.connections, project.viewport, { backgroundMode: project.backgroundMode, showImageInfo: project.showImageInfo || false });
            const localView: CanvasDraft = { ...sanitizedDraft, nodes: project.nodes, edges: project.connections };
            await canvasPersistence.load(sanitizedDraft, localView);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                chatSessions: storedSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: sanitizedDraft.settings.backgroundMode,
                showImageInfo: sanitizedDraft.settings.showImageInfo,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setProjectLoaded(true);
            const applyVersion = canvasApplyVersionRef.current;
            void hydrateAssistantImages(storedSessions)
                .then((restoredSessions) => {
                    if (canvasApplyVersionRef.current !== applyVersion) return;
                    setChatSessions(restoredSessions);
                    if (lastHistoryRef.current) lastHistoryRef.current = { ...lastHistoryRef.current, chatSessions: restoredSessions };
                })
                .catch(() => undefined);
        };
        void restore().catch((error) => {
            message.error(error instanceof Error ? error.message : "画布加载失败");
            navigate("/canvas", { replace: true });
        });
    }, [canvasPersistence.load, hydrated, message, navigate, openProject, projectId]);

    useEffect(() => {
        if (!canvasPersistence.migrationReport) return;
        const report = canvasPersistence.migrationReport;
        message.success(`画布迁移完成：${report.nodeCount} 个节点、${report.edgeCount} 条连线`);
    }, [canvasPersistence.migrationReport, message]);

    useEffect(() => {
        if (!projectLoaded) return;
        nodesRef.current.filter(hasResumableVideoTask).forEach((node) => void pollVideoNodeTask(node, true));
        // Resume once after the current canvas is restored, not on later config identity changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectLoaded]);

    useEffect(() => {
        if (mobileMode || !CODEX_AGENT_ENABLED || !projectLoaded || !["new", "recent", "choose"].includes(searchParams.get("mode") || "")) return;
        if (!searchParams.has("agentUrl") && !localAgentEnabled && !fragmentBootstrap) openAgentPanel();
    }, [fragmentBootstrap, localAgentEnabled, mobileMode, openAgentPanel, projectLoaded, searchParams]);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistoryEntry();
        const previous = lastHistoryRef.current;
        if (
            previous?.nodes === next.nodes &&
            previous.connections === next.connections &&
            previous.chatSessions === next.chatSessions &&
            previous.activeChatId === next.activeChatId &&
            previous.backgroundMode === next.backgroundMode &&
            previous.showImageInfo === next.showImageInfo
        )
            return;

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistoryEntry();
            const last = lastHistoryRef.current;
            if (!last) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), last];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = current;
            historyCommitTimerRef.current = null;
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, createHistoryEntry, nodes, projectLoaded, showImageInfo]);

    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        updateProject(projectId, { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo });
    }, [activeChatId, backgroundMode, chatSessions, connections, nodes, projectId, projectLoaded, showImageInfo, updateProject]);

    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        canvasPersistence.queueSave(createCanvasDraft(nodes, connections, mobileMode ? desktopViewportRef.current : viewport, { backgroundMode, showImageInfo }));
    }, [backgroundMode, canvasPersistence.queueSave, connections, mobileMode, nodes, projectLoaded, showImageInfo]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    useEffect(() => {
        if (!projectLoaded || mobileMode || previousMobileModeRef.current) return;
        desktopViewportRef.current = viewportRef.current;
        if(programmaticViewportRef.current&&JSON.stringify(programmaticViewportRef.current)===JSON.stringify(viewportRef.current)){
            updateProject(projectId,{viewport:viewportRef.current});return;
        }
        programmaticViewportRef.current=null;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { viewport: viewportRef.current });
            canvasPersistence.queueSave(createCanvasDraft(nodesRef.current, connectionsRef.current, viewportRef.current, { backgroundMode, showImageInfo }));
            viewportSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        };
    }, [backgroundMode, canvasPersistence.queueSave, mobileMode, projectId, projectLoaded, showImageInfo, updateProject, viewport]);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        viewportRef.current = viewport;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    useEffect(() => {
        const wasMobile = previousMobileModeRef.current;
        if (mobileMode !== wasMobile) focusAnimGenerationRef.current += 1;
        if (mobileMode !== wasMobile && focusAnimRef.current) {
            cancelAnimationFrame(focusAnimRef.current);
            focusAnimRef.current = null;
        }
        if (mobileMode && !wasMobile) {
            desktopViewportRef.current = viewportRef.current;
            restoreDesktopAgentPanelRef.current = useAgentStore.getState().panelOpen;
        }
        if (!mobileMode && wasMobile) {
            setViewport(desktopViewportRef.current);
            setMobilePanelOpen(false);
            if (restoreDesktopAgentPanelRef.current) openAgentPanel();
            restoreDesktopAgentPanelRef.current = false;
        }
        previousMobileModeRef.current = mobileMode;
    }, [mobileMode, openAgentPanel]);

    useEffect(() => {
        if (mobileMode && agentPanelOpen) closeAgentPanel();
    }, [agentPanelOpen, closeAgentPanel, mobileMode]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            const previous=canvasSizeRef.current,next={width:rect.width,height:rect.height};
            canvasSizeRef.current=next;
            setSize(next);
            if(didInitialCenterRef.current&&previous.width>0&&previous.height>0&&(previous.width!==next.width||previous.height!==next.height)){
                const view=preserveCanvasCenter(viewportRef.current,previous,next);programmaticViewportRef.current=view;viewportRef.current=view;setViewport(view);
            }
            // Cloud loading mounts the drawable later; keep its restored viewport on first observation.
            didInitialCenterRef.current = true;
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, [projectLoaded]);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [screenToCanvas, size.height, size.width]);

    useEffect(() => {
        const handoff = (location.state as { workbenchPrompt?: unknown } | null)?.workbenchPrompt;
        if (!projectLoaded || handoffInsertedRef.current || typeof handoff !== "string" || !handoff.trim()) return;
        handoffInsertedRef.current = true;
        const node = {
            ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: handoff.trim(), status: NODE_STATUS_SUCCESS }),
            title: "AI 文本结果",
        };
        setNodes((current) => [...current, node]);
        setSelectedNodeIds(new Set([node.id]));
        message.success("已将文本添加到画布");
    }, [getCanvasCenter, location.state, message, projectLoaded]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) {
                setReconnectingConnectionId(null);
                return;
            }

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const source = nodesRef.current.find((node) => node.id === fromNodeId);
            const target = nodesRef.current.find((node) => node.id === toNodeId);
            if (!source || !target) return;
            const resourceType = inferConnectionResourceType(source);
            const role = inferConnectionRole(source, target);
            const existing = connectionsRef.current.find((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId && conn.id !== reconnectingConnectionId);
            if (!existing) {
                setConnections((prev) => {
                    const next: CanvasConnection = { id: reconnectingConnectionId || `conn-${Date.now()}`, fromNodeId, toNodeId, sourcePortId: `${fromNodeId}:output`, targetPortId: `${toNodeId}:input`, resourceType, role };
                    return reconnectingConnectionId ? prev.map((item) => (item.id === reconnectingConnectionId ? next : item)) : [...prev, next];
                });
            }
            setReconnectingConnectionId(null);
            setContextMenu(null);
        },
        [message, reconnectingConnectionId, t],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Config | CanvasNodeType.Video | CanvasNodeType.Audio, pending: PendingConnectionCreate) => {
            const metadata = type === CanvasNodeType.Config ? { model: effectiveConfig.imageModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count) } : undefined;
            const newNode = createCanvasNode(type, pending.position, metadata);
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            const source = [...nodesRef.current, newNode].find((node) => node.id === connection.fromNodeId)!;
            const target = [...nodesRef.current, newNode].find((node) => node.id === connection.toNodeId)!;
            setConnections((prev) => [
                ...prev,
                { id: nanoid(), ...connection, sourcePortId: `${connection.fromNodeId}:output`, targetPortId: `${connection.toNodeId}:input`, resourceType: inferConnectionResourceType(source), role: inferConnectionRole(source, target) },
            ]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, setConnecting, t],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setReconnectingConnectionId(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current].reverse().forEach((node) => {
                const anchor = getConnectionTargetAnchor(node, current);
                const dx = world.x - anchor.x;
                const dy = world.y - anchor.y;
                const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                isNearNode = true;
                if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                if (priority < bestPriority) {
                    bestNodeId = node.id;
                    bestPriority = priority;
                }
            });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const visibleNodes = useMemo(() => {
        const padding = performanceMode ? 80 : 280;
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect?.width || size.width;
        const height = rect?.height || size.height;
        const viewLeft = -viewport.x / viewport.k - padding;
        const viewTop = -viewport.y / viewport.k - padding;
        const viewRight = viewLeft + width / viewport.k + padding * 2;
        const viewBottom = viewTop + height / viewport.k + padding * 2;

        return nodes.filter((node) => node.position.x + node.width > viewLeft && node.position.x < viewRight && node.position.y + node.height > viewTop && node.position.y < viewBottom);
    }, [nodes, performanceMode, size.height, size.width, viewport.k, viewport.x, viewport.y]);

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes]);
    // The toolbar follows a single selected node selected by click, creation, marquee, or keyboard.
    // It stays hidden for multi-selection and while isNodeDragging is true.
    const singleSelectedNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = (toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null) || (singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null);
    const dialogNode = dialogNodeId ? nodeById.get(dialogNodeId) || null : null;
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const superResolveNode = superResolveNodeId ? nodeById.get(superResolveNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const cameraMotionSourceNode = cameraMotionSourceNodeId ? nodeById.get(cameraMotionSourceNodeId) || null : null;
    const cameraMotionNode = cameraMotionSourceNodeId ? nodes.find((node) => node.type === CAMERA_MOTION_NODE_TYPE && node.metadata?.cameraMotion?.sourceImageNodeId === cameraMotionSourceNodeId) || null : null;
    const contextMenuNode = contextMenu?.type === "node" ? nodeById.get(contextMenu.nodeId) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const previewContent = previewImageId ? previewNode?.metadata?.images?.find((image) => image.id === previewImageId)?.content : previewNode?.metadata?.content;
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const selectedNodes = useMemo(() => nodes.filter((node) => selectedNodeIds.has(node.id)), [nodes, selectedNodeIds]);
    const unlockedSelectedIds = useMemo(() => new Set([...selectedNodeIds].filter((id) => !nodeById.get(id)?.locked)), [nodeById, selectedNodeIds]);
    const canGroupSelection = canGroupSelectedNodes(unlockedSelectedIds, nodes);
    const canUngroupSelection = canUngroupSelectedNodes(selectedNodeIds, nodes);
    const inspectorNode = singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null;
    const inspectorConnection = selectedConnectionId ? connections.find((connection) => connection.id === selectedConnectionId) || null : null;
    const inspectorReferences = useMemo(
        () => (inspectorNode ? connections.filter((connection) => connection.toNodeId === inspectorNode.id).flatMap((connection) => (nodeById.get(connection.fromNodeId) ? [nodeById.get(connection.fromNodeId)!] : [])) : []),
        [connections, inspectorNode, nodeById],
    );
    const activeNodeId = hasMultipleSelectedNodes ? null : hoveredNodeId || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        const addNode = (nodeId: string) => {
            nodeIds.add(nodeId);
            if (nodeById.get(nodeId)?.type === CanvasNodeType.Group) nodes.forEach((node) => node.metadata?.groupId === nodeId && nodeIds.add(node.id));
        };
        addNode(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            addNode(connection.fromNodeId);
            addNode(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections, nodeById, nodes]);

    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Config) return;
            map.set(node.id, buildNodeGenerationInputs(node.id, nodes, connections));
        });
        return map;
    }, [connections, nodes]);
    const mentionReferencesByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildNodeMentionReferences>>();
        nodes.forEach((node) => map.set(node.id, buildNodeMentionReferences(node, nodes, connections)));
        return map;
    }, [connections, nodes]);
    const connectedNodesByNodeId = useMemo(() => {
        const map = new Map<string, CanvasNodeData[]>();
        connections.forEach((connection) => {
            const source = nodeById.get(connection.fromNodeId);
            if (!source) return;
            const connected = map.get(connection.toNodeId);
            if (connected) connected.push(source);
            else map.set(connection.toNodeId, [source]);
        });
        return map;
    }, [connections, nodeById]);
    const referenceConnectedNodeIds = useMemo(
        () =>
            new Set(
                [
                    referencePickerNodeId,
                    ...(referencePickerNodeId
                        ? connectedNodesByNodeId.get(referencePickerNodeId)?.flatMap((node) => (node.type === CanvasNodeType.Group ? [node.id, ...getGroupResourceNodes(node.id, nodes).map((child) => child.id)] : [node.id])) || []
                        : []),
                ].filter((id): id is string => Boolean(id)),
            ),
        [connectedNodesByNodeId, nodes, referencePickerNodeId],
    );
    const { applyAgentOps } = useAgentBridge({
        projectId,
        title: currentProject?.title,
        nodes,
        connections,
        selectedNodeIds,
        viewport,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        generateNodeRef,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setViewport,
        setContextMenu,
    });

    const { pluginHost, renderPluginPanel, buildNodeToolbarItems } = usePluginHost({
        prepareGeneration: saveCanvasBeforeGeneration,
        projectId,
        effectiveConfig,
        isAiConfigReady,
        openConfigDialog,
        theme,
        nodesRef,
        connectionsRef,
        viewportRef,
        setNodes,
        setDialogNodeId,
        applyAgentOps,
    });
    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          model: effectiveConfig.imageModel || effectiveConfig.model,
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                      }
                    : undefined;
            const newNode = createCanvasNode(type, targetPosition, configMetadata);

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            // Display-only plugin nodes with hidePanel do not open a panel; custom Panels require autoOpenPanel on creation.
            // Plugin nodes declaring useBuiltinPanel open the built-in generation panel on creation, like image nodes.
            // Built-in image, video, and config nodes retain their existing open-on-create behavior.
            const wantsPanel = definition?.hidePanel
                ? false
                : definition?.Panel
                  ? Boolean(definition.autoOpenPanel)
                  : definition?.useBuiltinPanel
                    ? true
                    : isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Group;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, getCanvasCenter],
    );

    const createDramaTemplate = useCallback(() => {
        const created = buildDramaTemplate(getCanvasCenter());
        const nextNodes = [...nodesRef.current, ...created.nodes];
        const nextConnections = [...connectionsRef.current, ...created.connections];
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        setNodes(nextNodes);
        setConnections(nextConnections);
        setSelectedNodeIds(new Set([created.nodes[0]!.id]));
        setSelectedConnectionId(null);
        setDialogNodeId(created.nodes[0]!.id);
        message.success("已插入漫剧生产工作流");
    }, [getCanvasCenter, message]);

    const runDramaWorkflow = useCallback(
        async (scope: "current" | "selected" | "downstream" | "all") => {
            const selected = selectedNodeIdsRef.current;
            const currentId = toolbarNodeId || (selected.size === 1 ? [...selected][0] : undefined);
            let requested: Set<string> | undefined;
            if (scope === "current") requested = currentId ? new Set([currentId]) : new Set();
            if (scope === "selected") requested = new Set(selected);
            if (scope === "downstream") requested = currentId ? downstreamDramaNodeIds(new Set([currentId]), connectionsRef.current) : new Set();
            if (requested && !requested.size) {
                message.warning("请先选择一个漫剧节点");
                return;
            }
            const ordered = dramaExecutionOrder(nodesRef.current, connectionsRef.current, requested);
            if (!ordered.length) {
                message.warning("当前范围没有可执行的漫剧节点");
                return;
            }
            setDramaRunning(true);
            let completed = 0;
            let failed = 0;
            try {
                for (const planned of ordered) {
                    const node = nodesRef.current.find((item) => item.id === planned.id);
                    if (!node) continue;
                    const blocked = connectionsRef.current
                        .filter((edge) => edge.toNodeId === node.id)
                        .map((edge) => nodesRef.current.find((item) => item.id === edge.fromNodeId))
                        .some((upstream) => upstream?.workflowKind && upstream.metadata?.status === "error");
                    if (blocked) {
                        failed += 1;
                        pluginHost.updateMetadata(node.id, { status: "error", errorDetails: "上游节点执行失败，请修复后重试" });
                        continue;
                    }
                    const execute = getNodeDefinition(node.type)?.execute;
                    if (!execute) continue;
                    try {
                        await execute(buildNodeContext(pluginHost, node, theme, viewportRef.current.k, selected.has(node.id)));
                        completed += 1;
                    } catch {
                        failed += 1;
                    }
                }
                if (failed) message.warning(`工作流完成 ${completed} 个，失败或跳过 ${failed} 个`);
                else message.success(`工作流已完成 ${completed} 个节点`);
            } finally {
                setDramaRunning(false);
            }
        },
        [message, pluginHost, theme, toolbarNodeId],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const protectedGroupIds = new Set(nodesRef.current.filter((node) => node.locked && node.metadata?.groupId).map((node) => node.metadata!.groupId!));
            const allIds = new Set(nodesRef.current.filter((node) => ids.has(node.id) && !node.locked && !(node.type === CanvasNodeType.Group && protectedGroupIds.has(node.id))).map((node) => node.id));
            if (!allIds.size) {
                message.info(t("canvas.productivity.lockedSkipped"));
                return;
            }
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                return next.map((node) => {
                    const groupId = node.metadata?.groupId;
                    if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                    return node;
                });
            });
            setConnections((prev) => prev.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setCameraMotionSourceNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setReferencePickerNodeId((current) => (current && allIds.has(current) ? null : current));
            setExpandedBatchNodeIds((current) => new Set([...current].filter((nodeId) => !allIds.has(nodeId))));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, message, projectId, t],
    );

    const groupSelection = useCallback(() => {
        const selectedIds = new Set([...selectedNodeIdsRef.current].filter((id) => !nodesRef.current.find((node) => node.id === id)?.locked));
        const members = collectGroupMemberNodes(selectedIds, nodesRef.current);
        if (members.length < 2) return;
        const rect = getGroupWrapRect(members);
        const created = createCanvasNode(CanvasNodeType.Group, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
        const result = applyGroupSelection(selectedIds, nodesRef.current, connectionsRef.current, { ...created, position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height });
        if (!result) return;
        setNodes(result.nodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setSelectedConnectionId(null);
        setToolbarNodeId(result.selectedIds[0] || null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);

    const ungroupSelection = useCallback((ids?: Set<string>) => {
        const requested = ids || selectedNodeIdsRef.current;
        const protectedGroupIds = new Set(nodesRef.current.filter((node) => node.locked && node.metadata?.groupId).map((node) => node.metadata!.groupId!));
        const unlocked = new Set(
            [...requested].filter((id) => {
                const node = nodesRef.current.find((item) => item.id === id);
                return !node?.locked && !(node?.type === CanvasNodeType.Group && protectedGroupIds.has(id));
            }),
        );
        const result = applyUngroupSelection(unlocked, nodesRef.current, connectionsRef.current);
        if (!result) return;
        setNodes(result.nodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setSelectedConnectionId(null);
        setToolbarNodeId(result.selectedIds.length === 1 ? result.selectedIds[0] : null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);

    const deleteConnection = useCallback((connectionId: string) => {
        setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const toggleNodeLock = useCallback((nodeId: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, locked: !node.locked } : node)));
    }, []);

    const toggleSelectedLocks = useCallback(() => {
        const selected = selectedNodeIdsRef.current;
        const shouldLock = nodesRef.current.some((node) => selected.has(node.id) && !node.locked);
        setNodes((prev) => prev.map((node) => (selected.has(node.id) ? { ...node, locked: shouldLock } : node)));
    }, []);

    const alignSelection = useCallback((mode: CanvasAlignMode) => {
        setNodes((prev) => alignCanvasNodes(prev, selectedNodeIdsRef.current, mode));
    }, []);

    const distributeSelection = useCallback((axis: CanvasDistributeAxis) => {
        setNodes((prev) => distributeCanvasNodes(prev, selectedNodeIdsRef.current, axis));
    }, []);

    const autoLayout = useCallback(() => {
        setNodes((prev) => autoLayoutCanvasNodes(prev, connectionsRef.current));
    }, []);

    const updateConnectionRole = useCallback(
        (connectionId: string, role: NonNullable<CanvasConnection["role"]>) => {
            const connection = connectionsRef.current.find((item) => item.id === connectionId);
            const source = connection ? nodesRef.current.find((node) => node.id === connection.fromNodeId) : undefined;
            const resourceType = connection?.resourceType || (source ? inferConnectionResourceType(source) : undefined);
            if (!connection || !isConnectionRoleCompatible({ resourceType, role })) {
                message.warning(t("canvas.productivity.invalidConnectionRole"));
                return;
            }
            setConnections((prev) =>
                prev.map((item) =>
                    item.id === connectionId ? { ...item, resourceType, role, metadata: resourceType === "video" && (role === "motion" || role === "video_input" || role === "video_extension") ? { ...item.metadata, videoPurposeSelected: true, videoPurpose: role } : item.metadata } : item,
                ),
            );
        },
        [message, t],
    );

    const updateVideoReferencePurpose = useCallback(
        (fromNodeId: string, toNodeId: string, role: VideoReferencePurpose) => {
            const connection = connectionsRef.current.find((item) => item.fromNodeId === fromNodeId && item.toNodeId === toNodeId);
            if (connection) updateConnectionRole(connection.id, role);
        },
        [updateConnectionRole],
    );

    const reconnectConnection = useCallback(
        (connectionId: string) => {
            const connection = connectionsRef.current.find((item) => item.id === connectionId);
            if (!connection) return;
            setReconnectingConnectionId(connectionId);
            setSelectedConnectionId(connectionId);
            setMouseWorld({ x: nodesRef.current.find((node) => node.id === connection.fromNodeId)?.position.x || 0, y: nodesRef.current.find((node) => node.id === connection.fromNodeId)?.position.y || 0 });
            setConnecting({ nodeId: connection.fromNodeId, handleType: "source" });
        },
        [setConnecting],
    );

    const disconnectNodeReference = useCallback((fromNodeId: string, toNodeId: string) => {
        setConnections((prev) => prev.filter((connection) => connection.fromNodeId !== fromNodeId || connection.toNodeId !== toNodeId));
    }, []);

    const startNodeReferenceSelection = useCallback(
        (nodeId: string) => {
            const connectedSourceIds = new Set(
                connectionsRef.current
                    .filter((connection) => connection.toNodeId === nodeId)
                    .flatMap((connection) => {
                        const source = nodesRef.current.find((node) => node.id === connection.fromNodeId);
                        return source?.type === CanvasNodeType.Group ? [source.id, ...getGroupResourceNodes(source.id, nodesRef.current).map((child) => child.id)] : [connection.fromNodeId];
                    }),
            );
            const hasAvailableReference = nodesRef.current.some((node) => node.id !== nodeId && !connectedSourceIds.has(node.id) && isCanvasReferenceNode(node, nodesRef.current));
            if (!hasAvailableReference) {
                message.warning(t("canvas.references.noneAvailable"));
                return;
            }
            setReferencePickerNodeId(nodeId);
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
        },
        [message, t],
    );

    const exitNodeReferenceSelection = useCallback(() => {
        if (!referencePickerNodeId) return;
        setSelectedNodeIds(new Set([referencePickerNodeId]));
        setDialogNodeId(referencePickerNodeId);
        setReferencePickerNodeId(null);
    }, [referencePickerNodeId]);

    const selectNodeReference = useCallback(
        (fromNodeId: string) => {
            if (!referencePickerNodeId || referenceConnectedNodeIds.has(fromNodeId)) return;
            const source = nodesRef.current.find((node) => node.id === fromNodeId);
            if (!source || !isCanvasReferenceNode(source, nodesRef.current)) return;
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId, toNodeId: referencePickerNodeId }]);
            exitNodeReferenceSelection();
        },
        [exitNodeReferenceSelection, referenceConnectedNodeIds, referencePickerNodeId],
    );

    useEffect(() => {
        if (!referencePickerNodeId) return;
        const exit = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopImmediatePropagation();
            exitNodeReferenceSelection();
        };
        window.addEventListener("keydown", exit, true);
        return () => window.removeEventListener("keydown", exit, true);
    }, [exitNodeReferenceSelection, referencePickerNodeId]);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source) return;

        const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const next: CanvasNodeData = {
            ...source,
            id,
            title: `${source.title} Copy`,
            position: { x: source.position.x + 36, y: source.position.y + 36 },
            metadata: copyCanvasNodeMetadata(source.metadata),
        };

        setNodes((prev) => [...prev, next]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (next.type !== CanvasNodeType.Group) setDialogNodeId(id);
    }, []);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = nodesRef.current
            .filter((node) => selectedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => selectedIds.has(connection.fromNodeId) && selectedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: copyCanvasNodeMetadata(node.metadata),
            };
        });

        const pastedNodes = nextNodes.map((node) => {
            const groupId = node.metadata?.groupId;
            if (!groupId) return node;
            return { ...node, metadata: { ...node.metadata, groupId: idMap.get(groupId) } };
        });

        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const fromNodeId = idMap.get(connection.fromNodeId);
            const toNodeId = idMap.get(connection.toNodeId);
            if (!fromNodeId || !toNodeId) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId,
                    toNodeId,
                },
            ];
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const resetViewport = useCallback(() => {
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [size.height, size.width]);

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const generation = ++focusAnimGenerationRef.current;
            const startedInMobileMode = window.matchMedia(CANVAS_MOBILE_QUERY).matches;
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
            let startTime: number | null = null;
            const step = (now: number) => {
                if (generation !== focusAnimGenerationRef.current || window.matchMedia(CANVAS_MOBILE_QUERY).matches !== startedInMobileMode) return;
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const t = easeOutCubic(progress);
                setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);
        },
        [size.height, size.width],
    );

    const focusAgentNodes=useCallback((ids:string[])=>{
        const found=nodesRef.current.filter(n=>ids.includes(n.id));if(!found.length)return;
        const minX=Math.min(...found.map(n=>n.position.x)),minY=Math.min(...found.map(n=>n.position.y)),maxX=Math.max(...found.map(n=>n.position.x+n.width)),maxY=Math.max(...found.map(n=>n.position.y+n.height));
        const k=Math.max(0.05,Math.min(1,(size.width-160)/Math.max(1,maxX-minX),(size.height-160)/Math.max(1,maxY-minY)));
        const target={k,x:size.width/2-(minX+maxX)*k/2,y:size.height/2-(minY+maxY)*k/2};
        if(focusAnimRef.current)cancelAnimationFrame(focusAnimRef.current);focusAnimGenerationRef.current++;
        programmaticViewportRef.current=target;viewportRef.current=target;setViewport(target);setSelectedNodeIds(new Set(found.map(n=>n.id)));setSelectedConnectionId(null);
    },[size.height,size.width]);
    useAutoCutBridge(projectId, projectLoaded, nodes, nodesRef, setNodes);
    useNativeAgentBridge(projectId, canvasPersistence.refreshExternal, focusAgentNodes,canvasPersistence.compareExternal,canvasPersistence.keepDraft);

    const openedReferenceLibrary = useRef("");
    useEffect(() => {
        const key = `${projectId}:${location.key}`;
        if (!projectLoaded || size.width <= 0 || size.height <= 0 || searchParams.get("open") !== "pose-costume" || openedReferenceLibrary.current === key) return;
        openedReferenceLibrary.current = key;
        let library = nodesRef.current.find((node) => node.type === POSE_COSTUME_NODE_TYPE);
        if (!library) {
            if (!["owner", "admin", "editor"].includes(currentProject?.role || "")) {
                message.info("当前项目只有查看权限，尚无已保存的姿势与服装参考库");
                return;
            }
            library = createCanvasNode(POSE_COSTUME_NODE_TYPE, getCanvasCenter());
            const next = [...nodesRef.current, library];
            nodesRef.current = next;
            setNodes(next);
        }
        focusNode(library.id);
        setDialogNodeId(library.id);
    }, [currentProject?.role, focusNode, getCanvasCenter, location.key, message, projectId, projectLoaded, searchParams, size.height, size.width]);

    const focusedKnowledgeLink = useRef("");
    useEffect(() => {
        const id = searchParams.get("knowledgeNode"), key = projectId + ":" + id;
        if (!id || !projectLoaded || focusedKnowledgeLink.current === key || !nodes.some(n => n.id === id && n.type === "knowledge:document")) return;
        focusedKnowledgeLink.current = key;
        focusNode(id);
    }, [projectId, projectLoaded, nodes, searchParams, focusNode]);

    const focusMobileNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            focusAnimGenerationRef.current += 1;
            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            focusAnimRef.current = null;
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setViewport({ x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k });
            setMobilePanelOpen(false);
        },
        [size.height, size.width],
    );

    useEffect(() => () => void (focusAnimRef.current && cancelAnimationFrame(focusAnimRef.current)), []);

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [size.height, size.width],
    );

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        setNodes(entry.nodes);
        setConnections(entry.connections);
        setChatSessions(entry.chatSessions);
        setActiveChatId(entry.activeChatId);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setTimeout(() => {
            lastHistoryRef.current = entry;
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, []);

    const undoCanvas = useCallback(() => {
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory]);

    const redoCanvas = useCallback(() => {
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory]);

    const createAndOpenProject = useCallback(async () => {
        try {
            const id = await createProject(t("canvas.defaultTitle", { count: useCanvasStore.getState().projects.length + 1 }));
            navigate(`/canvas/${id}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("apiErrors.requestFailed"));
        }
    }, [createProject, message, navigate, t]);

    const deleteCurrentProject = useCallback(async () => {
        try {
            const workspace = await deleteProjects([projectId]);
            cleanupAssetImages();
            navigate(`/canvas/${workspace.projectId}`, { replace: true });
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("apiErrors.requestFailed"));
        }
    }, [cleanupAssetImages, deleteProjects, message, navigate, projectId, t]);

    const exportCurrentProject = useCallback(async () => {
        const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
        if (!project) return message.error(t("canvas.projectPage.notFound"));
        const hide = message.loading(t("canvas.projectPage.exporting"), 0);
        try {
            await exportCanvasProjects([project], project.title || t("canvas.title"));
            message.success(t("canvas.projectPage.exported"));
        } catch (error) {
            console.error(error);
            message.error(t("canvas.sidePanel.exportFailed"));
        } finally {
            hide();
        }
    }, [message, projectId, t]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    // Selection-only logic shared by the bubbling drag entry point and outer capture handler.
    // Returns the single target ID after the click, or null for multi-selection or deselection, to sync the toolbar.
    const selectNodeByEvent = useCallback((event: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
        const nextSelected = new Set(selectedNodeIdsRef.current);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
            else nextSelected.add(nodeId);
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }
        setSelectedNodeIds(nextSelected);
        const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
        setToolbarNodeId(soloId);
        return { nextSelected, soloId };
    }, []);

    const handleMobileNodeSelect = useCallback(
        (nodeId: string) => {
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            selectNodeByEvent({ shiftKey: false, metaKey: false, ctrlKey: false }, nodeId);
        },
        [selectNodeByEvent],
    );

    // Capture-phase selection lets any inner element, including textarea or iframe, select the node and show its toolbar.
    // It only selects; body onMouseDown still starts dragging, so text selection inside editors does not drag the node.
    // Cache the capture result for the following bubbling drag handler to avoid applying shift-selection twice.
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    const handleNodeSelectCapture = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
        },
        [selectNodeByEvent],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        // Capture already selected the node; this only starts dragging, with a fallback selection if capture did not run.
        const currentNodes = nodesRef.current;
        const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
        pendingSelectionRef.current = null;
        const clickedNode = currentNodes.find((node) => node.id === nodeId);
        if (clickedNode?.locked) {
            if (clickedNode.type !== CanvasNodeType.Group) setDialogNodeId(nodeId);
            return;
        }
        const dragIds = new Set(nextSelected);
        currentNodes.forEach((node) => {
            if (!nextSelected.has(node.id)) return;
            if (node.type === CanvasNodeType.Group) {
                currentNodes.forEach((child) => {
                    if (child.metadata?.groupId === node.id && !child.locked) dragIds.add(child.id);
                });
            }
        });
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            startX: event.clientX,
            startY: event.clientY,
            lastDx: 0,
            lastDy: 0,
            initialSelectedNodes: currentNodes.filter((node) => dragIds.has(node.id) && !node.locked).map((node) => ({ id: node.id, x: node.position.x, y: node.position.y })),
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) return;

        const wasClick = !dragRef.current.hasMoved && dragRef.current.initialSelectedNodes.length === 1;
        const clickedNodeId = dragRef.current.initialSelectedNodes[0]?.id;
        const dx = clientX == null ? 0 : dragRef.current.lastDx;
        const dy = clientY == null ? 0 : dragRef.current.lastDy;
        const initialPositions = dragRef.current.initialSelectedNodes;

        historyPausedRef.current = false;
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        setDropTargetGroupId(null);
        setAlignmentGuides({});
        if (dragRef.current.hasMoved && clientX != null && clientY != null) {
            const movedIds = new Set(initialPositions.map((item) => item.id));
            setNodes((prev) => {
                const moved = prev.map((node) => {
                    const initial = initialPositions.find((item) => item.id === node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                const targetGroup = findGroupDropTarget(movedIds, moved);
                if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                return moved.map((node) => {
                    if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                    const groupId = findContainingGroupId(node, moved);
                    if (node.metadata?.groupId === groupId) return node;
                    return { ...node, metadata: { ...node.metadata, groupId } };
                });
            });
        }

        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.lastDx = 0;
        dragRef.current.lastDy = 0;
        dragRef.current.initialSelectedNodes = [];
        if (wasClick && clickedNodeId) {
            const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
            const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
            if (clickedDefinition?.hidePanel) {
                // Clicking a display-only plugin node selects it without opening a lower panel.
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else if (clickedNode?.type !== CanvasNodeType.Group) {
                setDialogNodeId(clickedNodeId);
            }
        }
    }, []);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                const dx = (event.clientX - dragRef.current.startX) / currentViewport.k;
                const dy = (event.clientY - dragRef.current.startY) / currentViewport.k;
                const initialPositions = dragRef.current.initialSelectedNodes;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                const movedIds = new Set(initialPositions.map((item) => item.id));
                const rawPreviewNodes = nodesRef.current.map((node) => {
                    const initial = initialPositions.find((item) => item.id === node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                const snap = snapCanvasNodes(
                    rawPreviewNodes.filter((node) => movedIds.has(node.id)),
                    rawPreviewNodes.filter((node) => !movedIds.has(node.id)),
                    8 / currentViewport.k,
                );
                const snappedDx = dx + snap.dx;
                const snappedDy = dy + snap.dy;
                dragRef.current.lastDx = snappedDx;
                dragRef.current.lastDy = snappedDy;
                setAlignmentGuides(snap.guides);
                const previewNodes = nodesRef.current.map((node) => {
                    const initial = initialPositions.find((item) => item.id === node.id);
                    return initial ? { ...node, position: { x: initial.x + snappedDx, y: initial.y + snappedDy } } : node;
                });
                setDropTargetGroupId(findGroupDropTarget(movedIds, previewNodes)?.id || null);

                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    setNodes((prev) =>
                        prev.map((node) => {
                            const initial = initialPositions.find((item) => item.id === node.id);
                            return initial ? { ...node, position: { x: initial.x + snappedDx, y: initial.y + snappedDy } } : node;
                        }),
                    );
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [finishNodeDrag, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current.forEach((node) => {
                const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                if (intersects) nextSelected.add(node.id);
            });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setReconnectingConnectionId(null);
                    setConnecting(null);
                } else if (reconnectingConnectionId) {
                    setReconnectingConnectionId(null);
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, reconnectingConnectionId, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelNodeDrag = () => finishNodeDrag();
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    const createImageFileNode = useCallback(async (file: File, position: Position) => {
        const image = await uploadImage(file);
        const size = fitNodeSize(image.width, image.height);
        const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newNode: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: file.name,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: imageMetadata(image),
        };

        setNodes((prev) => [...prev, newNode]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createVideoFileNode = useCallback(async (file: File, position: Position) => {
        const video = await uploadMediaFile(file, "video");
        const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Video,
                title: file.name,
                position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
                width: size.width,
                height: size.height,
                metadata: videoMetadata(video),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createAudioFileNode = useCallback(async (file: File, position: Position) => {
        const audio = await uploadMediaFile(file, "audio");
        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
        const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Audio,
                title: file.name,
                position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                width: spec.width,
                height: spec.height,
                metadata: audioMetadata(audio),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
    }, []);

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || t("canvas.projectPage.clipboardText"),
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter, t],
    );

    const pasteSystemClipboard = useCallback(async () => {
        if (!navigator.clipboard) return;

        const items = await navigator.clipboard.read();
        const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
        if (imageItem) {
            const imageType = imageItem.types.find((type) => type.startsWith("image/"));
            if (!imageType) return;
            const blob = await imageItem.getType(imageType);
            const file = new File([blob], "clipboard-image.png", { type: imageType });
            void createImageFileNode(file, getCanvasCenter());
            message.success(t("canvas.projectPage.clipboardImageAdded"));
            return;
        }

        const text = await navigator.clipboard.readText();
        if (createTextNodeFromClipboard(text)) message.success(t("canvas.projectPage.clipboardTextAdded"));
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message, t]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true'],[data-canvas-no-zoom],[data-canvas-shortcuts-ignore]"))
                return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "g") {
                if (event.shiftKey) {
                    if (canUngroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                        event.preventDefault();
                        ungroupSelection();
                    }
                    return;
                }
                if (canGroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                    event.preventDefault();
                    groupSelection();
                }
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [copySelectedNodes, deleteConnection, deleteNodes, groupSelection, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, undoCanvas, ungroupSelection]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && !node.locked ? { ...node, width, height, position: position || node.position } : node)));
    }, []);

    const handleNodeResizeStart = useCallback((nodeId: string) => {
        if (!nodesRef.current.find((node) => node.id === nodeId)?.locked) setIsNodeResizing(true);
    }, []);
    const handleNodeResizeEnd = useCallback(() => setIsNodeResizing(false), []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || node.type !== CanvasNodeType.Image) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, content, texts: node.metadata?.texts?.map((text) => (text.id === node.metadata?.primaryTextId ? { ...text, content } : text)) } } : node)));
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const handleInspectorNodeUpdate = useCallback((nodeId: string, patch: Partial<Pick<CanvasNodeData, "title">>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)));
    }, []);

    const handleInspectorMetadataUpdate = useCallback((nodeId: string, patch: CanvasNodeMetadata) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...patch } } : node)));
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        setExpandedBatchNodeIds((current) => {
            const next = new Set(current);
            if (next.has(nodeId)) next.delete(nodeId);
            else next.add(nodeId);
            return next;
        });
    }, []);

    const setBatchPrimary = useCallback((nodeId: string, itemId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                if (node.type === CanvasNodeType.Text) {
                    const text = node.metadata?.texts?.find((item) => item.id === itemId);
                    return text?.content ? { ...node, metadata: { ...node.metadata, content: text.content, primaryTextId: text.id } } : node;
                }
                const image = node.metadata?.images?.find((item) => item.id === itemId);
                if (!image?.content) return node;
                const edge = Math.max(node.width, node.height);
                const size = node.metadata?.freeResize ? { width: node.width, height: node.height } : fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
                return {
                    ...node,
                    position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 },
                    ...size,
                    metadata: {
                        ...node.metadata,
                        content: image.content,
                        storageKey: image.storageKey,
                        naturalWidth: image.naturalWidth,
                        naturalHeight: image.naturalHeight,
                        bytes: image.bytes,
                        mimeType: image.mimeType,
                        primaryImageId: image.id,
                    },
                };
            }),
        );
    }, []);

    const duplicateBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        const id = nanoid();
        const edge = Math.max(node.width, node.height);
        const size = fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
        const copy: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: node.title,
            position: { x: node.position.x + node.width * 2 + 96, y: node.position.y + node.height / 2 - size.height / 2 },
            ...size,
            metadata: {
                content: image.content,
                storageKey: image.storageKey,
                naturalWidth: image.naturalWidth,
                naturalHeight: image.naturalHeight,
                bytes: image.bytes,
                mimeType: image.mimeType,
                status: NODE_STATUS_SUCCESS,
                prompt: node.metadata?.prompt,
                generationType: node.metadata?.generationType,
                model: node.metadata?.model,
                size: node.metadata?.size,
                quality: node.metadata?.quality,
                background: node.metadata?.background,
                references: node.metadata?.references,
            },
        };
        setNodes((prev) => [...prev, copy]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt } } : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
    }, []);

    const openDepthMotionForReference = useCallback(
        async (targetNode: CanvasNodeData, sourceNode: CanvasNodeData) => {
            const closeLoading = message.loading(t("depthMotion.canvasLoadingSource"), 0);
            try {
                let blob = sourceNode.metadata?.storageKey ? await getMediaBlob(sourceNode.metadata.storageKey) : null;
                if (!blob) {
                    const url = await resolveMediaUrl(sourceNode.metadata?.storageKey, sourceNode.metadata?.content || "");
                    if (!url) throw new Error(t("depthMotion.canvasSourceUnavailable"));
                    const response = await fetch(withLocalProxy(url));
                    if (!response.ok) throw new Error(t("depthMotion.canvasSourceUnavailable"));
                    blob = await response.blob();
                }
                const sourceName = sourceNode.title || "reference-video.mp4";
                const sourceFile = new File([blob], sourceName, { type: blob.type || sourceNode.metadata?.mimeType || "video/mp4" });
                setDepthMotionContext({ targetNodeId: targetNode.id, sourceNodeId: sourceNode.id, sourceFile });
            } catch (cause) {
                message.error(cause instanceof Error ? cause.message : t("depthMotion.canvasSourceUnavailable"));
            } finally {
                closeLoading();
            }
        },
        [message, t],
    );

    const addCanvasDepthReference = useCallback(
        async (result: DepthVideoResult, sourceName: string) => {
            const context = depthMotionContext;
            if (!context) return;
            const sourceNode = nodesRef.current.find((item) => item.id === context.sourceNodeId);
            const targetNode = nodesRef.current.find((item) => item.id === context.targetNodeId);
            if (!sourceNode || !targetNode) throw new Error(t("depthMotion.canvasSourceUnavailable"));

            const stored = await uploadMediaFile(result.blob, "depth-motion");
            const size = fitNodeSize(stored.width || result.width, stored.height || result.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
            const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            let y = targetNode.position.y + targetNode.height + 48;
            const x = targetNode.position.x + targetNode.width / 2 - size.width / 2;
            while (nodesRef.current.some((item) => item.position.x < x + size.width && item.position.x + item.width > x && item.position.y < y + size.height && item.position.y + item.height > y)) y += size.height + 32;

            const requestedSeconds = Math.max(1, Math.round(result.durationMs / 1000));
            const generationConfig = buildGenerationConfig(effectiveConfig, targetNode, "video");
            const model = selectedVideoModel(generationConfig);
            const duration = supportedReferenceDuration(videoParameter(model, "duration"), requestedSeconds);
            const videoModelParameters = updateVideoModelParameter(generationConfig, model, "duration", duration.value);
            const nextNode: CanvasNodeData = {
                id,
                type: CanvasNodeType.Video,
                title: t("depthMotion.canvasNodeTitle", { name: sourceName }),
                position: { x, y },
                width: size.width,
                height: size.height,
                metadata: { ...videoMetadata(stored), durationMs: result.durationMs, frameRate: result.frameRate },
            };
            const targetPatch: Partial<CanvasNodeMetadata> = { seconds: duration.value, videoMode: "multiref", videoModelParameters };
            const nextNodes = nodesRef.current.map((item) => (item.id === targetNode.id ? applyNodeConfigPatch(item, targetPatch) : item)).concat(nextNode);
            const nextConnections = connectionsRef.current
                .filter((item) => item.fromNodeId !== sourceNode.id || item.toNodeId !== targetNode.id)
                .concat({ id: nanoid(), fromNodeId: nextNode.id, toNodeId: targetNode.id, resourceType: "video", role: "motion" });
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setDepthMotionContext(null);
            message.success(t("depthMotion.canvasAdded", { seconds: duration.value }));
            if (duration.adjusted) message.info(t("depthMotion.canvasDurationAdjusted", { source: requestedSeconds, target: duration.value }));
        },
        [depthMotionContext, effectiveConfig, message, t],
    );

    const downloadNodeImage = useCallback(
        (node: CanvasNodeData) => {
            if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
            void downloadMedia(node.metadata.content, `canvas-${node.type}-${node.id}.${node.type === CanvasNodeType.Video ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(node.metadata.mimeType) : imageExtension(node.metadata.content)}`);
        },
        [downloadMedia],
    );

    const downloadBatchImage = useCallback(
        (node: CanvasNodeData, imageId: string) => {
            const image = node.metadata?.images?.find((item) => item.id === imageId);
            if (!image?.content) return;
            void downloadMedia(image.content, `canvas-image-${node.id}-${image.id}.${imageExtension(image.content)}`);
        },
        [downloadMedia],
    );

    const captureVideoNodeFrame = useCallback(
        async (nodeId: string, position: VideoFramePosition) => {
            setContextMenu(null);
            const node = nodesRef.current.find((item) => item.id === nodeId);
            const video = Array.from(containerRef.current!.querySelectorAll<HTMLVideoElement>("video[data-canvas-video]")).find((item) => item.dataset.canvasVideo === nodeId);
            if (node?.type !== CanvasNodeType.Video || !node.metadata?.content || !video) return message.error(t("canvas.videoFrames.failed"));
            try {
                const image = await uploadImage(await captureVideoFrame(node.metadata.content, position, video.currentTime));
                const size = fitNodeSize(image.width, image.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const id = nanoid();
                const x = node.position.x + node.width + 96;
                let y = node.position.y + node.height / 2 - size.height / 2;
                while (nodesRef.current.some((item) => item.id !== node.id && item.position.x < x + size.width && item.position.x + item.width > x && item.position.y < y + size.height && item.position.y + item.height > y)) y += size.height + 24;
                const child: CanvasNodeData = {
                    id,
                    type: CanvasNodeType.Image,
                    title: t(`canvas.videoFrames.${position}Title`, { name: node.title || t("assets.kinds.video") }),
                    position: { x, y },
                    ...size,
                    metadata: imageMetadata(image),
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: id }]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                setDialogNodeId(id);
                message.success(t("canvas.videoFrames.captured"));
            } catch {
                message.error(t("canvas.videoFrames.failed"));
            }
        },
        [message, t],
    );

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error(t("canvas.projectPage.noTextToSave"));
                addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasText"), coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error(t("canvas.projectPage.noVideoToSave"));
                addAsset({
                    kind: "video",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasVideo"),
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (!node.metadata?.content) return message.error(t("canvas.projectPage.noImageToSave"));
            const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
            addAsset({
                kind: "image",
                title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasImage"),
                coverUrl: node.metadata.content,
                tags: [],
                source: "Canvas",
                data: {
                    dataUrl,
                    storageKey: node.metadata.storageKey,
                    width: node.metadata.naturalWidth || node.width,
                    height: node.metadata.naturalHeight || node.height,
                    bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                    mimeType: node.metadata.mimeType || "image/png",
                },
                metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
            });
            message.success(t("common.addedToAssets"));
        },
        [addAsset, message, t],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || !node.metadata?.content) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(
                    CanvasNodeType.Text,
                    { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY },
                    { content: t("canvas.projectPage.reversePreset"), prompt: t("canvas.projectPage.reversePreset"), status: NODE_STATUS_SUCCESS, fontSize: 14 },
                ),
                title: t("canvas.projectPage.reverseTitle"),
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: t("canvas.reverseComposer", { imageId: node.id, textId: textNode.id }),
                    },
                ),
                title: t("canvas.projectPage.reverseConfigTitle"),
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message, t],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        if (!node.metadata?.content) return;
        const cropped = await cropDataUrl(node.metadata.content, crop);
        const image = await uploadImage(cropped);
        const width = Math.min(node.width, Math.max(220, image.width));
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Cropped Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width,
            height: width * (image.height / image.width),
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        setCropNodeId(null);
    }, []);

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const pieces = await splitDataUrl(node.metadata.content, params);
            const gap = 16;
            const cellWidth = node.width / params.columns;
            const cellHeight = node.height / params.rows;
            const startX = node.position.x + node.width + 96;
            const startY = node.position.y;
            const childNodes = await Promise.all(
                pieces.map(async (piece) => {
                    const image = await uploadImage(piece.dataUrl);
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: t("canvas.projectPage.splitTitle", { name: node.title || t("assets.kinds.image"), row: piece.row + 1, column: piece.column + 1 }),
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                }),
            );
            setNodes((prev) => [...prev, ...childNodes]);
            setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
            setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
            message.success(t("canvas.projectPage.splitSuccess", { count: childNodes.length }));
        },
        [message, t],
    );

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1", size: node.metadata?.size || "auto" };
            if (payload.generate && !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            if (payload.generate && !(await confirmGenerationRisk())) return;
            const prompt = t("canvas.projectPage.maskPrompt", { source: imageReferenceLabel(0), mask: imageReferenceLabel(1), prompt: userPrompt });
            setMaskEditNodeId(null);
            const maskImage = await uploadImage(payload.maskDataUrl);
            const maskNodeId = nanoid();
            const childId = nanoid();
            const source = { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const maskSource = { id: maskNodeId, name: "mask.png", type: maskImage.mimeType || "image/png", dataUrl: maskImage.url, storageKey: maskImage.storageKey };
            const references = [source, maskSource];
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, references);
            const childMetadata = payload.generate ? { prompt, status: NODE_STATUS_LOADING, ...generationMetadata } : { prompt };
            setNodes((prev) => [
                ...prev,
                {
                    id: maskNodeId,
                    type: CanvasNodeType.Image,
                    title: t("canvas.projectPage.maskNodeTitle"),
                    position: { x: node.position.x, y: node.position.y + node.height + 96 },
                    width: node.width,
                    height: node.height,
                    metadata: imageMetadata(maskImage),
                },
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: userPrompt.slice(0, 32) || t("canvas.projectPage.maskResult"),
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: node.width,
                    height: node.height,
                    metadata: childMetadata,
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }, { id: nanoid(), fromNodeId: maskNodeId, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            if (!payload.generate) return;
            setRunningNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(generationConfig, prompt, references, { projectId, nodeId: node.id, idempotencyKey: `canvas:${childId}:mask`, signal: controller.signal }).then((items) => items[0]);
                const uploaded = await storeGeneratedImage(image, controller.signal);
                const size = fitNodeSize(uploaded.width, uploaded.height, node.width, node.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.maskFailed");
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                setRunningNodeId(null);
            }
        },
        [confirmGenerationRisk, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, projectId, startGenerationRequest, t],
    );

    const upscaleImageNode = useCallback(async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
        if (!node.metadata?.content) return;
        setUpscaleNodeId(null);
        const upscaled = await upscaleDataUrl(node.metadata.content, params);
        const image = await uploadImage(upscaled);
        const size = fitNodeSize(image.width, image.height);
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Upscaled Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width: size.width,
            height: size.height,
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
    }, []);

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            if (!(await confirmGenerationRisk())) return;
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildAngleLabel(params);
            const prompt = buildAnglePrompt(params);
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [
                { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey },
            ]);
            setAngleNodeId(null);
            setRunningNodeId(childId);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: imageConfig.width,
                    height: imageConfig.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(
                    generationConfig,
                    prompt,
                    [
                        {
                            id: node.id,
                            name: `${node.title || node.id}.png`,
                            type: node.metadata.mimeType || "image/png",
                            dataUrl: node.metadata.content,
                            storageKey: node.metadata.storageKey,
                            assetId: node.metadata.assetId,
                            assetVersionId: node.metadata.assetVersionId,
                        },
                    ],
                    {
                        projectId,
                        nodeId: node.id,
                        idempotencyKey: `canvas:${childId}:angle`,
                        signal: controller.signal,
                    },
                ).then((items) => items[0]);
                const uploaded = await storeGeneratedImage(image, controller.signal);
                const size = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                setRunningNodeId(null);
            }
        },
        [confirmGenerationRisk, effectiveConfig, finishGenerationRequest, openConfigDialog, projectId, startGenerationRequest, t],
    );

    const saveCameraMotion = useCallback(
        async (result: CameraMotionEditorResult) => {
            const sourceNode = nodesRef.current.find((node) => node.id === result.motion.sourceImageNodeId);
            if (!sourceNode?.metadata?.content) throw new Error("原图片节点已不存在，请重新选择图片");
            if (result.generate && !(await confirmGenerationRisk())) return;
            const existingMotionNode = nodesRef.current.find((node) => node.type === CAMERA_MOTION_NODE_TYPE && node.metadata?.cameraMotion?.sourceImageNodeId === sourceNode.id);
            const previousVersionId = existingMotionNode?.metadata?.assetVersionId;
            const file = new File([result.guideBlob], `camera-motion-${sourceNode.id}.png`, { type: "image/png" });
            const asset = await uploadCloudAsset(projectId, file, {
                assetId: existingMotionNode?.metadata?.assetId,
                kind: "image",
                source: "edit",
                parentVersionIds: previousVersionId ? [previousVersionId] : [],
                provenance: { purpose: "camera-motion-guide", sourceImageNodeId: sourceNode.id, schemaVersion: result.motion.schemaVersion },
            });
            const version = currentVersion(asset);
            if (!version) throw new Error("运镜引导图上传失败，请稍后重试");
            const guideUrl = await getCloudAssetDownloadUrl(version.id);
            const guideSize = fitNodeSize(sourceNode.metadata.naturalWidth || sourceNode.width, sourceNode.metadata.naturalHeight || sourceNode.height, 360, 280);
            const motionNode: CanvasNodeData = existingMotionNode
                ? {
                      ...existingMotionNode,
                      ...guideSize,
                      metadata: {
                          ...existingMotionNode.metadata,
                          content: guideUrl,
                          storageKey: version.storageKey,
                          assetId: asset.id,
                          assetVersionId: version.id,
                          mimeType: version.mimeType,
                          bytes: version.bytes,
                          naturalWidth: version.width || sourceNode.metadata.naturalWidth,
                          naturalHeight: version.height || sourceNode.metadata.naturalHeight,
                          status: NODE_STATUS_SUCCESS,
                          cameraMotion: result.motion,
                      },
                  }
                : {
                      ...createCanvasNode(
                          CAMERA_MOTION_NODE_TYPE,
                          { x: sourceNode.position.x + sourceNode.width + 96 + guideSize.width / 2, y: sourceNode.position.y + sourceNode.height / 2 },
                          {
                              content: guideUrl,
                              storageKey: version.storageKey,
                              assetId: asset.id,
                              assetVersionId: version.id,
                              mimeType: version.mimeType,
                              bytes: version.bytes,
                              naturalWidth: version.width || sourceNode.metadata.naturalWidth,
                              naturalHeight: version.height || sourceNode.metadata.naturalHeight,
                              status: NODE_STATUS_SUCCESS,
                              cameraMotion: result.motion,
                          },
                      ),
                      ...guideSize,
                  };

            const currentNodes = nodesRef.current;
            const currentConnections = connectionsRef.current;
            let nextNodes: CanvasNodeData[] = existingMotionNode ? currentNodes.map((node) => (node.id === motionNode.id ? motionNode : node)) : [...currentNodes, motionNode];
            let nextConnections: CanvasConnection[] = currentConnections.some((connection) => connection.fromNodeId === sourceNode.id && connection.toNodeId === motionNode.id)
                ? currentConnections
                : [...currentConnections, { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: motionNode.id, resourceType: "image", role: "identity", order: 0 }];
            let videoNode: CanvasNodeData | null = null;
            let generationConfigMissing = false;

            if (result.generate) {
                const selectedVideoModel = /seedance[-_.]?2[-_.]?5/i.test(effectiveConfig.videoModel) ? effectiveConfig.videoModel : defaultConfig.videoModel;
                videoNode = createCanvasNode(
                    CanvasNodeType.Video,
                    { x: motionNode.position.x + motionNode.width + 96 + NODE_DEFAULT_SIZE[CanvasNodeType.Video].width / 2, y: motionNode.position.y + motionNode.height / 2 },
                    {
                        prompt: result.motion.prompt,
                        status: NODE_STATUS_LOADING,
                        model: selectedVideoModel,
                        size: effectiveConfig.size,
                        seconds: effectiveConfig.videoSeconds,
                        vquality: effectiveConfig.vquality,
                        generateAudio: effectiveConfig.videoGenerateAudio,
                        watermark: effectiveConfig.videoWatermark,
                        videoMode: "multiref",
                        videoBitrateMode: effectiveConfig.videoBitrateMode,
                        videoOutputFormat: effectiveConfig.videoOutputFormat,
                        videoModelParameters: effectiveConfig.videoModelParameters,
                        references: [sourceNode.metadata.storageKey || sourceNode.metadata.content, version.storageKey],
                    },
                );
                const generationConfig = buildGenerationConfig(effectiveConfig, videoNode, "video");
                if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                    videoNode = null;
                    generationConfigMissing = true;
                    openConfigDialog(true);
                } else {
                    nextNodes = [...nextNodes, videoNode];
                    nextConnections = [
                        ...nextConnections,
                        { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: videoNode.id, resourceType: "image", role: "identity", order: 0 },
                        { id: nanoid(), fromNodeId: motionNode.id, toNodeId: videoNode.id, resourceType: "image", role: "composition", order: 1 },
                    ];
                }
            }

            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([videoNode?.id || motionNode.id]));
            setSelectedConnectionId(null);
            setCameraMotionSourceNodeId(null);

            const saved = await canvasPersistence.saveDraftNow(createCanvasDraft(nextNodes, nextConnections, mobileMode ? desktopViewportRef.current : viewportRef.current, { backgroundMode, showImageInfo }));
            if (!saved) {
                if (videoNode) setNodes((current) => current.map((node) => (node.id === videoNode!.id ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: "画布保存失败，未提交视频生成" } } : node)));
                throw new Error("画布保存失败，轨迹已保留在当前页面但未提交视频生成");
            }
            if (!videoNode) {
                if (generationConfigMissing) message.warning("运镜轨迹已保存；请先配置 Seedance 2.5 后再生成视频");
                else message.success("运镜轨迹已保存");
                return;
            }

            const targetVideoNode = videoNode;
            const generationConfig = buildGenerationConfig(effectiveConfig, targetVideoNode, "video");
            const originalReference = sourceNodeReferenceImages(sourceNode).map((image) => ({ ...image, role: "identity" as const }));
            const guideReference: ReferenceImage = {
                id: motionNode.id,
                name: `${motionNode.title}.png`,
                type: version.mimeType || "image/png",
                dataUrl: guideUrl,
                storageKey: version.storageKey,
                assetId: asset.id,
                assetVersionId: version.id,
                role: "composition",
            };
            const controller = startGenerationRequest(targetVideoNode.id, motionNode.id, targetVideoNode.id);
            setRunningNodeId(targetVideoNode.id);
            message.success("运镜轨迹已保存，视频任务已开始");
            void completeVideoNodeTask(targetVideoNode.id, generationConfig, result.motion.prompt, [...originalReference, guideReference], controller.signal, targetVideoNode.metadata, [], [], targetVideoNode.id)
                .catch((error) => {
                    if (isGenerationCanceled(error)) return;
                    const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                    message.error(errorDetails);
                    setNodes((current) => current.map((node) => (node.id === targetVideoNode.id ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                })
                .finally(() => {
                    finishGenerationRequest(targetVideoNode.id, controller);
                    setRunningNodeId((current) => (current === targetVideoNode.id ? null : current));
                });
        },
        [backgroundMode, canvasPersistence.saveDraftNow, completeVideoNodeTask, confirmGenerationRisk, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, mobileMode, openConfigDialog, projectId, showImageInfo, startGenerationRequest, t],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || []).filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/") || isAudioFile(f));
            if (!files.length) {
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            const target = uploadTargetRef.current;
            const basePosition = target?.position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const STAGGER = 40; // Offset between multiple imported files.

            // When replacing a target node, use the first file as the replacement and create the rest nearby.
            if (target?.nodeId) {
                const [first, ...rest] = files;

                // Replace the target node with the first file.
                if (isAudioFile(first)) {
                    const audio = await uploadMediaFile(first, "audio");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Audio,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                      width: spec.width,
                                      height: spec.height,
                                      metadata: { ...node.metadata, ...audioMetadata(audio), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else if (first.type.startsWith("video/")) {
                    const video = await uploadMediaFile(first, "video");
                    const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Video,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 },
                                      width: nextSize.width,
                                      height: nextSize.height,
                                      metadata: { ...node.metadata, ...videoMetadata(video), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else {
                    const image = await uploadImage(first);
                    const s = fitNodeSize(image.width, image.height);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Image,
                                      title: first.name,
                                      width: s.width,
                                      height: s.height,
                                      metadata: {
                                          ...node.metadata,
                                          ...imageMetadata(image),
                                          errorDetails: undefined,
                                          freeResize: false,
                                          images: undefined,
                                          generationType: undefined,
                                          model: undefined,
                                          size: undefined,
                                          quality: undefined,
                                          count: undefined,
                                          references: undefined,
                                          primaryImageId: undefined,
                                      },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                }

                // Create the remaining files near the target node.
                for (let i = 0; i < rest.length; i++) {
                    const offsetPos = { x: basePosition.x + (i + 1) * STAGGER, y: basePosition.y + (i + 1) * STAGGER };
                    const f = rest[i];
                    if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            } else {
                // Without a replacement target, create all files near the canvas center.
                for (let i = 0; i < files.length; i++) {
                    const offsetPos = { x: basePosition.x + i * STAGGER, y: basePosition.y + i * STAGGER };
                    const f = files[i];
                    if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            }

            uploadTargetRef.current = null;
            event.target.value = "";
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, screenToCanvas, size.height, size.width],
    );

    const knowledgeProject = useRef(projectId);
    knowledgeProject.current = projectId;
    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const assetPayload = event.dataTransfer.getData(CANVAS_ASSET_DRAG_TYPE);
            const knowledgePayload = event.dataTransfer.getData(knowledgeDragType);
            if (knowledgePayload) {
                try {
                    const raw = JSON.parse(knowledgePayload);
                    const ref: KnowledgeReference = { spaceId: raw.spaceId, documentId: raw.documentId, mode: "latest" };
                    const position = screenToCanvas(event.clientX, event.clientY);
                    void referenceSummary(projectId, ref).then(value => {
                        if (knowledgeProject.current !== projectId) return;
                        const node = createCanvasNode("knowledge:document", position, { knowledgeReference: ref });
                        setNodes(prev => [...prev, { ...node, title: value.title }]);
                    }).catch(e => message.error(e.message));
                } catch { message.error("知识拖拽标识无效"); }
                return;
            }
            if (assetPayload) {
                try {
                    insertAssetAtRef.current?.(JSON.parse(assetPayload) as InsertAssetPayload, screenToCanvas(event.clientX, event.clientY));
                } catch {
                    message.error(t("canvas.sidePanel.addFailed"));
                }
                return;
            }
            const files = Array.from(event.dataTransfer.files).filter((item) => item.type.startsWith("image/") || item.type.startsWith("video/") || isAudioFile(item));
            if (!files.length) return;

            const basePos = screenToCanvas(event.clientX, event.clientY);
            const STAGGER = 40;
            for (let i = 0; i < files.length; i++) {
                const pos = { x: basePos.x + i * STAGGER, y: basePos.y + i * STAGGER };
                const f = files[i];
                if (isAudioFile(f)) {
                    void createAudioFileNode(f, pos);
                } else if (f.type.startsWith("video/")) {
                    void createVideoFileNode(f, pos);
                } else {
                    void createImageFileNode(f, pos);
                }
            }
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, message, screenToCanvas, t, projectId],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProject?.title || t("canvas.projectPage.untitledCanvas"));
        setTitleEditing(true);
    }, [currentProject?.title, t]);

    const finishTitleEditing = useCallback(async () => {
        const nextTitle = titleDraft.trim();
        if (!nextTitle) return setTitleEditing(false);
        try {
            await renameProject(projectId, nextTitle);
            setTitleEditing(false);
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("apiErrors.requestFailed"));
        }
    }, [message, projectId, renameProject, t, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
    }, []);

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => {
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            const generationConfig = buildGenerationConfig(effectiveConfig, sourceNode, mode);
            const knowledgeInputs = getGenerationResourceNodes(nodeId, nodesRef.current, connectionsRef.current).flatMap(n => n.type === CanvasNodeType.Group ? getGroupResourceNodes(n.id, nodesRef.current) : [n]).some(n => n.type === "knowledge:document");
            if (knowledgeInputs && (mode !== "text" || !isServerManagedConfig(generationConfig))) { message.error("知识正文引用请使用平台文本模型或 AI 编剧节点，先生成文本后再连接媒体工作流"); return; }
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            if (!(await confirmGenerationRisk())) return;
            if (!(await saveCanvasBeforeGeneration())) return;

            // useBuiltinPanel.writeBackToSelf reuses built-in generation while writing the result back to the plugin node.
            // Image mode currently supports display-only nodes such as panoramas, with a useBuiltinPanel.promptPrefix.
            const builtinPanel = sourceNode ? getNodeDefinition(sourceNode.type)?.useBuiltinPanel : undefined;
            if (sourceNode && builtinPanel?.writeBackToSelf && builtinPanel.mode === "image") {
                const scene = prompt.trim();
                if (!scene) return;
                setRunningNodeId(nodeId);
                const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: scene, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));
                try {
                    const fullPrompt = (builtinPanel.promptPrefix || "") + scene;
                    const context = await hydrateNodeGenerationContext(buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, fullPrompt));
                    const refs = context.referenceImages;
                    const image = refs.length
                        ? await requestEdit({ ...generationConfig, count: "1" }, context.prompt, refs, { projectId, nodeId, idempotencyKey: `canvas:${nodeId}:${nanoid()}`, signal: controller.signal }).then((items) => items[0])
                        : await requestGeneration({ ...generationConfig, count: "1" }, context.prompt, { projectId, nodeId, idempotencyKey: `canvas:${nodeId}:${nanoid()}`, signal: controller.signal }).then((items) => items[0]);
                    const uploaded = await storeGeneratedImage(image, controller.signal);
                    setNodes((prev) =>
                        prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: scene, model: generationConfig.model, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)),
                    );
                    setDialogNodeId(null);
                } catch (error) {
                    if (!isGenerationCanceled(error)) {
                        const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                        message.error(errorDetails);
                        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                    }
                } finally {
                    finishGenerationRequest(nodeId, controller);
                }
                return;
            }

            setRunningNodeId(nodeId);
            const runController = startGenerationRequest(nodeId, nodeId, nodeId);
            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            const generationContext = await hydrateNodeGenerationContext(
                buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, editingTextNode ? t("canvas.projectPage.editTextPrompt", { source: sourceTextContent, prompt }) : prompt),
            );
            const effectivePrompt = generationContext.prompt.trim();
            if (runController.signal.aborted) {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId(null);
                return;
            }
            const markSourceStatus = sourceNode?.type !== CanvasNodeType.Image && !editingTextNode;
            if (!effectivePrompt && (mode === "text" || mode === "audio")) {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId(null);
                return;
            }
            let pendingChildIds: string[] = [];
            if (markSourceStatus)
                setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...(node.type === CanvasNodeType.Config ? {} : { prompt }), status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));

            try {
                if (mode === "image") {
                    const count = getGenerationCount(generationConfig.count);
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && !sourceNode?.metadata?.content;
                    const sourceReference =
                        isImageNode && sourceNode?.metadata?.content
                            ? [{ id: sourceNode.id, name: `${sourceNode.title || sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                            : [];
                    const referenceImages = [...new Map([...sourceReference, ...generationContext.referenceImages].map((image) => [image.id, image])).values()];
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationMetadata = buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages);
                    const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : isImageNode ? CanvasNodeType.Image : CanvasNodeType.Text];
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const rootId = isEmptyImageNode ? nodeId : nanoid();
                    const imageIds = Array.from({ length: count }, () => nanoid());
                    pendingChildIds = [rootId];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: isEmptyImageNode ? parentPosition.x : parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - imageConfig.height / 2,
                        },
                        width: isEmptyImageNode ? sourceNode?.width || imageConfig.width : imageConfig.width,
                        height: isEmptyImageNode ? sourceNode?.height || imageConfig.height : imageConfig.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            images: imageIds.map((id) => ({ id, status: NODE_STATUS_LOADING, content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" })),
                            ...generationMetadata,
                        },
                    };

                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isConfigNode
                                    ? {
                                          ...node,
                                          metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined },
                                      }
                                    : isEmptyImageNode
                                      ? {
                                            ...node,
                                            position: rootNode.position,
                                            width: rootNode.width,
                                            height: rootNode.height,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                        }
                                      : isImageNode
                                        ? {
                                              ...node,
                                              metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                          }
                                        : {
                                              ...node,
                                              type: CanvasNodeType.Text,
                                              title: prompt.slice(0, 32) || "Prompt",
                                              width: parentConfig.width,
                                              height: parentConfig.height,
                                              metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                          }
                                : node,
                        ),
                        ...(isEmptyImageNode ? [] : [rootNode]),
                    ]);
                    if (!isEmptyImageNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const controller = rootId === nodeId ? runController : startGenerationRequest(rootId, nodeId, nodeId, runController);
                    let hasSuccess = false;
                    let hasFailure = false;
                    let firstError = "";
                    await Promise.all(
                        imageIds.map(async (imageId) => {
                            try {
                                const image = referenceImages.length
                                    ? await requestEdit({ ...generationConfig, count: "1" }, effectivePrompt, referenceImages, { projectId, nodeId, idempotencyKey: `canvas:${rootId}:${imageId}`, signal: controller.signal }).then((items) => items[0])
                                    : await requestGeneration({ ...generationConfig, count: "1" }, effectivePrompt, { projectId, nodeId, idempotencyKey: `canvas:${rootId}:${imageId}`, signal: controller.signal }).then((items) => items[0]);
                                const uploaded = await storeGeneratedImage(image, controller.signal);
                                const imageSize = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                                const item: CanvasNodeImage = {
                                    id: imageId,
                                    status: NODE_STATUS_SUCCESS,
                                    content: uploaded.url,
                                    storageKey: uploaded.storageKey,
                                    naturalWidth: uploaded.width,
                                    naturalHeight: uploaded.height,
                                    bytes: uploaded.bytes,
                                    mimeType: uploaded.mimeType,
                                    assetId: uploaded.assetId,
                                    assetVersionId: uploaded.assetVersionId,
                                    generationJobId: uploaded.generationJobId,
                                };
                                setNodes((prev) =>
                                    prev.map((node) => {
                                        if (node.id !== rootId) return node;
                                        const images = node.metadata?.images?.map((image) => (image.id === imageId ? item : image)) || [];
                                        if (node.metadata?.primaryImageId) return { ...node, metadata: { ...node.metadata, images } };
                                        const center = { x: node.position.x + node.width / 2, y: node.position.y + node.height / 2 };
                                        return {
                                            ...node,
                                            position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                                            ...imageSize,
                                            metadata: {
                                                ...node.metadata,
                                                content: item.content,
                                                storageKey: item.storageKey,
                                                naturalWidth: item.naturalWidth,
                                                naturalHeight: item.naturalHeight,
                                                bytes: item.bytes,
                                                mimeType: item.mimeType,
                                                assetId: item.assetId,
                                                assetVersionId: item.assetVersionId,
                                                generationJobId: item.generationJobId,
                                                images,
                                                primaryImageId: imageId,
                                            },
                                        };
                                    }),
                                );
                                hasSuccess = true;
                                if (isConfigNode) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                                return true;
                            } catch (error) {
                                if (isGenerationCanceled(error)) return false;
                                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                                if (!firstError) firstError = errorDetails;
                                hasFailure = true;
                                setNodes((prev) =>
                                    prev.map((node) =>
                                        node.id === rootId ? { ...node, metadata: { ...node.metadata, images: node.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails } : image)) } } : node,
                                    ),
                                );
                            }
                            return false;
                        }),
                    );
                    if (rootId !== nodeId) finishGenerationRequest(rootId, controller);
                    if (controller.signal.aborted) {
                        setNodes((prev) => prev.map((node) => (node.id === nodeId && isConfigNode && node.metadata?.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node)));
                        return;
                    }
                    if (hasFailure) {
                        message.error(hasSuccess ? t("canvas.projectPage.partialFailed") : firstError || t("canvas.projectPage.generationFailed"));
                    }
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : t("canvas.projectPage.generationFailed") } }
                                : node.id === rootId
                                  ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : firstError || t("canvas.projectPage.allFailed") } }
                                  : node,
                        ),
                    );
                    return;
                }

                if (mode === "video") {
                    const spec = nodeSizeFromRatio(generationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const isEmptyVideoNode = sourceNode?.type === CanvasNodeType.Video && !sourceNode.metadata?.content;
                    const videoId = isEmptyVideoNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const videoNode: CanvasNodeData = {
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: effectivePrompt.slice(0, 32) || "Generated Video",
                        position: isEmptyVideoNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y },
                        width: isEmptyVideoNode ? sourceNode.width : spec.width,
                        height: isEmptyVideoNode ? sourceNode.height : spec.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            model: generationConfig.model,
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            videoMode: generationConfig.videoMode,
                            videoBitrateMode: generationConfig.videoBitrateMode,
                            videoOutputFormat: generationConfig.videoOutputFormat,
                            videoModelParameters: generationConfig.videoModelParameters,
                            references: generationReferenceUrls(generationContext),
                        },
                    };
                    pendingChildIds = [videoId];
                    setNodes((prev) =>
                        isEmptyVideoNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...videoNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), videoNode],
                    );
                    if (!isEmptyVideoNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: videoId }]);
                    const controller = startGenerationRequest(videoId, nodeId, nodeId, runController);
                    try {
                        await completeVideoNodeTask(
                            videoId,
                            generationConfig,
                            effectivePrompt,
                            generationContext.referenceImages,
                            controller.signal,
                            {
                                size: generationConfig.size,
                                seconds: generationConfig.videoSeconds,
                                vquality: generationConfig.vquality,
                                generateAudio: generationConfig.videoGenerateAudio,
                                watermark: generationConfig.videoWatermark,
                                videoMode: generationConfig.videoMode,
                                videoBitrateMode: generationConfig.videoBitrateMode,
                                videoOutputFormat: generationConfig.videoOutputFormat,
                                videoModelParameters: generationConfig.videoModelParameters,
                                references: generationReferenceUrls(generationContext),
                            },
                            generationContext.referenceVideos,
                            generationContext.referenceAudios,
                            nodeId,
                        );
                    } catch (error) {
                        if (!isGenerationCanceled(error)) {
                            const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                            setNodes((prev) => failVideoResult(prev, videoId, errorDetails));
                        }
                        throw error;
                    } finally {
                        finishGenerationRequest(videoId, controller);
                    }
                    return;
                }

                if (mode === "audio") {
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && !sourceNode.metadata?.content;
                    const audioId = isEmptyAudioNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: isEmptyAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: isEmptyAudioNode ? sourceNode.width : spec.width,
                        height: isEmptyAudioNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, ...buildAudioGenerationMetadata(generationConfig) },
                    };
                    pendingChildIds = [audioId];
                    setNodes((prev) =>
                        isEmptyAudioNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode],
                    );
                    if (!isEmptyAudioNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId }]);
                    const controller = startGenerationRequest(audioId, nodeId, nodeId, runController);
                    try {
                        const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, effectivePrompt, { signal: controller.signal }), generationConfig.audioFormat);
                        setNodes((prev) => prev.map((node) => (node.id === audioId ? { ...node, metadata: { ...node.metadata, ...audioMetadata(audio), prompt: effectivePrompt, ...buildAudioGenerationMetadata(generationConfig) } } : node)));
                    } finally {
                        finishGenerationRequest(audioId, controller);
                    }
                    return;
                }

                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = getGenerationCount(String(sourceNode?.metadata?.textCount || 1));
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const isEmptyTextNode = sourceNode?.type === CanvasNodeType.Text && !sourceTextContent;
                const rootId = isEmptyTextNode ? nodeId : nanoid();
                const textIds = Array.from({ length: textCount }, () => nanoid());
                const rootNode: CanvasNodeData = {
                    id: rootId,
                    type: CanvasNodeType.Text,
                    title: effectivePrompt.slice(0, 32) || "Generated Text",
                    position: isEmptyTextNode ? sourceNode.position : { x: parentPosition.x + parentConfig.width + 96, y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 },
                    width: isEmptyTextNode ? sourceNode.width : textConfig.width,
                    height: isEmptyTextNode ? sourceNode.height : textConfig.height,
                    metadata: {
                        prompt: effectivePrompt,
                        status: NODE_STATUS_LOADING,
                        fontSize: 14,
                        model: generationConfig.model,
                        reasoningEffort: generationConfig.reasoningEffort,
                        textCount,
                        texts: textIds.map((id) => ({ id, status: NODE_STATUS_LOADING, content: "" })),
                        primaryTextId: textIds[0],
                    },
                };
                pendingChildIds = [rootId];
                setNodes((prev) =>
                    isEmptyTextNode
                        ? prev.map((node) => (node.id === nodeId ? { ...node, ...rootNode } : node))
                        : [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), rootNode],
                );
                if (!isEmptyTextNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]);
                setSelectedNodeIds(new Set([nodeId]));
                setSelectedConnectionId(null);
                setDialogNodeId(nodeId);

                const controller = rootId === nodeId ? runController : startGenerationRequest(rootId, nodeId, nodeId, runController);
                const results = await Promise.all(
                    textIds.map(async (textId): Promise<CanvasNodeText | null> => {
                        let streamed = "";
                        try {
                            const answer = await requestImageQuestion(
                                generationConfig,
                                buildNodeResponseMessages({ ...generationContext, prompt: effectivePrompt }),
                                (text) => {
                                    streamed = text;
                                    setNodes((prev) =>
                                        prev.map((node) =>
                                            node.id === rootId
                                                ? {
                                                      ...node,
                                                      metadata: {
                                                          ...node.metadata,
                                                          ...(node.metadata?.primaryTextId === textId ? { content: text } : {}),
                                                          texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, content: text } : item)),
                                                      },
                                                  }
                                                : node,
                                        ),
                                    );
                                },
                                { signal: controller.signal, projectId, nodeId, idempotencyKey: `canvas-text:${nodeId}:${textId}`, onJobCreated: knowledgeInputs && textId === textIds[0] ? id => setNodes(prev => prev.map(n => n.id === rootId ? { ...n, metadata: { ...n.metadata, generationJobId: id, knowledgeSourceJob: true } } : n)) : undefined },
                            );
                            const content = answer || streamed;
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === rootId
                                        ? {
                                              ...node,
                                              metadata: {
                                                  ...node.metadata,
                                                  ...(node.metadata?.primaryTextId === textId ? { content } : {}),
                                                  texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, content, status: NODE_STATUS_SUCCESS } : item)),
                                              },
                                          }
                                        : node,
                                ),
                            );
                            return { id: textId, status: NODE_STATUS_SUCCESS, content } satisfies CanvasNodeText;
                        } catch (error) {
                            if (isGenerationCanceled(error)) return null;
                            const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                            setNodes((prev) =>
                                prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, status: NODE_STATUS_ERROR, errorDetails } : item)) } } : node)),
                            );
                            return { id: textId, status: NODE_STATUS_ERROR, content: "", errorDetails } satisfies CanvasNodeText;
                        }
                    }),
                );
                if (rootId !== nodeId) finishGenerationRequest(rootId, controller);
                if (controller.signal.aborted) return;
                const completedTexts = results.flatMap((item) => (item?.status === NODE_STATUS_SUCCESS ? [item] : []));
                const failedTexts = results.filter((item) => item?.status === NODE_STATUS_ERROR);
                const firstText = completedTexts[0];
                if (completedTexts.length <= 1) setExpandedBatchNodeIds((current) => new Set([...current].filter((id) => id !== rootId)));
                if (failedTexts.length) message.error(firstText ? t("canvas.projectPage.partialTextFailed") : failedTexts[0]?.errorDetails || t("canvas.projectPage.generationFailed"));
                setNodes((prev) =>
                    prev.map((node) => {
                        if (node.id === rootId) {
                            const primaryText = completedTexts.find((text) => text.id === node.metadata?.primaryTextId) || firstText;
                            return {
                                ...node,
                                metadata: {
                                    ...node.metadata,
                                    content: primaryText?.content || "",
                                    texts: completedTexts,
                                    primaryTextId: primaryText?.id,
                                    status: primaryText ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                    errorDetails: primaryText ? undefined : t("canvas.projectPage.generationFailed"),
                                },
                            };
                        }
                        return node.id === nodeId && isConfigNode
                            ? { ...node, metadata: { ...node.metadata, status: firstText ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: firstText ? undefined : t("canvas.projectPage.generationFailed") } }
                            : node;
                    }),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((node) =>
                        node.id === nodeId || pendingChildIds.includes(node.id)
                            ? node.id === nodeId && !markSourceStatus
                                ? node
                                : {
                                      ...node,
                                      metadata: {
                                          ...node.metadata,
                                          status: NODE_STATUS_ERROR,
                                          errorDetails,
                                      },
                                  }
                            : node,
                    ),
                );
            } finally {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId(null);
            }
        },
        [completeVideoNodeTask, confirmGenerationRisk, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, projectId, saveCanvasBeforeGeneration, startGenerationRequest, t],
    );
    useEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData, imageId?: string) => {
            if (!(await saveCanvasBeforeGeneration())) return;
            if (hasResumableVideoTask(node)) {
                let resumableNode = node;
                if (node.metadata?.videoTaskProvider === "managed" && node.metadata.videoTaskId) {
                    try {
                        const job = await getManagedJob(node.metadata.videoTaskId);
                        if (job.status === "failed" && job.error?.retryable) {
                            if (!(await confirmGenerationRisk())) return;
                            const retried = await retryManagedJob(job.id);
                            resumableNode = { ...node, metadata: { ...node.metadata, videoTaskId: retried.id } };
                            setNodes((prev) => prev.map((item) => (item.id === node.id ? resumableNode : item)));
                        }
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : t("canvas.projectPage.generationFailed"));
                        return;
                    }
                }
                await pollVideoNodeTask(resumableNode);
                return;
            }
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            const savedImageMetadata = node.type === CanvasNodeType.Image ? node.metadata : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          size: savedImageMetadata.size || effectiveConfig.size,
                          background: savedImageMetadata.background ?? effectiveConfig.background,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(effectiveConfig, sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            const context = hasSavedImageMetadata ? null : await hydrateNodeGenerationContext(buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, sourceNode.metadata?.prompt || node.metadata?.prompt || ""));
            const prompt = (savedImageMetadata?.prompt || context?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.retryPromptMissing"));
                return;
            }
            const generationType = savedImageMetadata?.generationType;
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            const retryReferenceImages =
                hasSavedImageMetadata && savedImageMetadata
                    ? await resolveMetadataReferences(savedImageMetadata, nodesRef.current)
                    : useReferenceImages
                      ? context?.referenceImages.length
                          ? context.referenceImages
                          : sourceNodeReferenceImages(sourceNode)
                      : [];
            if (useReferenceImages && !retryReferenceImages) {
                message.error(t("canvas.projectPage.referenceMissing"));
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      errorDetails: item.metadata?.content ? undefined : t("canvas.projectPage.referenceMissing"),
                                      images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails: t("canvas.projectPage.referenceMissing") } : image)),
                                  },
                              }
                            : item,
                    ),
                );
                return;
            }
            const retryImages = retryReferenceImages || [];

            if (!(await confirmGenerationRisk())) return;
            setRunningNodeId(node.id);
            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? {
                              ...item,
                              metadata: {
                                  ...item.metadata,
                                  status: NODE_STATUS_LOADING,
                                  errorDetails: undefined,
                                  images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_LOADING, errorDetails: undefined } : image)),
                              },
                          }
                        : item,
                ),
            );
            const controller = startGenerationRequest(node.id, sourceNode.id, node.id);

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    if (node.metadata?.knowledgeSourceJob && node.metadata.generationJobId) {
                        const previous = await getManagedJob(node.metadata.generationJobId, controller.signal);
                        const started = previous.status === "failed" ? await retryManagedJob(previous.id) : previous;
                        const job = await waitForManagedJob(started.id, controller.signal);
                        const answer = String(job.artifacts?.find(a => a.text)?.text || "");
                        if (!answer) throw new Error("知识生成任务没有可用文本结果");
                        setNodes(prev => prev.map(item => item.id === node.id ? { ...item, metadata: { ...item.metadata, content: answer, generationJobId: job.id, status: NODE_STATUS_SUCCESS, texts: item.metadata?.texts?.map(text => text.id === item.metadata?.primaryTextId ? { ...text, content: answer, status: NODE_STATUS_SUCCESS, errorDetails: undefined } : text) } } : item));
                        return;
                    }
                    let streamed = "";
                    const answer = await requestImageQuestion(
                        generationConfig,
                        buildNodeResponseMessages({ ...context, prompt }),
                        (text) => {
                            streamed = text;
                            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)));
                        },
                        { signal: controller.signal },
                    );
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: answer || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    await completeVideoNodeTask(
                        node.id,
                        generationConfig,
                        prompt,
                        retryImages,
                        controller.signal,
                        {
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            videoMode: generationConfig.videoMode,
                            videoModelParameters: generationConfig.videoModelParameters,
                        },
                        context?.referenceVideos || [],
                        context?.referenceAudios || [],
                    );
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, prompt, { signal: controller.signal }), generationConfig.audioFormat);
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, ...audioMetadata(audio), prompt, ...buildAudioGenerationMetadata(generationConfig) } } : item)));
                    return;
                }

                const image = useReferenceImages
                    ? await requestEdit(generationConfig, prompt, retryImages, { projectId, nodeId: node.id, idempotencyKey: `canvas:${node.id}:retry:${nanoid()}`, signal: controller.signal }).then((items) => items[0])
                    : await requestGeneration(generationConfig, prompt, { projectId, nodeId: node.id, idempotencyKey: `canvas:${node.id}:retry:${nanoid()}`, signal: controller.signal }).then((items) => items[0]);
                const uploadedImage = await storeGeneratedImage(image, controller.signal);
                const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const retryImage: CanvasNodeImage = {
                    id: imageId || node.metadata?.primaryImageId || nanoid(),
                    status: NODE_STATUS_SUCCESS,
                    content: uploadedImage.url,
                    storageKey: uploadedImage.storageKey,
                    naturalWidth: uploadedImage.width,
                    naturalHeight: uploadedImage.height,
                    bytes: uploadedImage.bytes,
                    mimeType: uploadedImage.mimeType,
                    assetId: uploadedImage.assetId,
                    assetVersionId: uploadedImage.assetVersionId,
                    generationJobId: uploadedImage.generationJobId,
                };
                const generationMetadata = savedImageMetadata?.generationType
                    ? {
                          generationType: savedImageMetadata.generationType,
                          model: generationConfig.model,
                          size: generationConfig.size,
                          quality: generationConfig.quality,
                          ...(generationConfig.background ? { background: generationConfig.background } : {}),
                          count: savedImageMetadata.count || 1,
                          references: savedImageMetadata.references,
                      }
                    : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages);
                setNodes((prev) =>
                    prev.map((item) => {
                        if (item.id !== node.id) return item;
                        const makePrimary = !imageId || !item.metadata?.content;
                        const edge = imageId ? Math.max(item.width, item.height) : 0;
                        const imageSize =
                            imageId && item.metadata?.freeResize
                                ? { width: item.width, height: item.height }
                                : imageId
                                  ? fitNodeSize(uploadedImage.width, uploadedImage.height, edge, edge)
                                  : fitNodeSize(uploadedImage.width, uploadedImage.height, imageConfig.width, imageConfig.height);
                        return {
                            ...item,
                            type: CanvasNodeType.Image,
                            ...(makePrimary
                                ? { width: imageSize.width, height: imageSize.height, ...(imageId ? { position: { x: item.position.x + item.width / 2 - imageSize.width / 2, y: item.position.y + item.height / 2 - imageSize.height / 2 } } : {}) }
                                : {}),
                            metadata: {
                                ...item.metadata,
                                ...(makePrimary ? imageMetadata(uploadedImage) : { status: NODE_STATUS_SUCCESS }),
                                images: item.metadata?.images?.map((current) => (current.id === retryImage.id ? retryImage : current)),
                                primaryImageId: makePrimary ? retryImage.id : item.metadata?.primaryImageId,
                                prompt,
                                ...generationMetadata,
                            },
                        };
                    }),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      errorDetails: item.metadata?.content ? undefined : errorDetails,
                                      images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails } : image)),
                                  },
                              }
                            : item,
                    ),
                );
            } finally {
                finishGenerationRequest(node.id, controller);
                setRunningNodeId(null);
            }
        },
        [completeVideoNodeTask, confirmGenerationRisk, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, pollVideoNodeTask, projectId, saveCanvasBeforeGeneration, startGenerationRequest, t],
    );

    const deleteBatchImage = useCallback((nodeId: string, imageId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        if ((node?.metadata?.images?.length || 0) <= 2) setExpandedBatchNodeIds((current) => new Set([...current].filter((id) => id !== nodeId)));
        setNodes((prev) =>
            prev.map((item) => {
                if (item.id !== nodeId) return item;
                const images = item.metadata?.images?.filter((image) => image.id !== imageId) || [];
                return { ...item, metadata: { ...item.metadata, images, count: images.length, primaryImageId: item.metadata?.primaryImageId === imageId ? images[0]?.id : item.metadata?.primaryImageId } };
            }),
        );
    }, []);

    const retryBatchImage = useCallback((node: CanvasNodeData, imageId: string) => void handleRetryNode(node, imageId), [handleRetryNode]);

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.emptyTextImage"));
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    model: effectiveConfig.imageModel || effectiveConfig.model,
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, t],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage, position?: Position) => {
            const storedImage = image.assetVersionId
                ? { url: image.dataUrl, storageKey: image.storageKey, width: image.width || 1, height: image.height || 1, bytes: 0, mimeType: image.mimeType || "image/png", assetId: image.assetId, assetVersionId: image.assetVersionId }
                : image.storageKey
                  ? { url: image.dataUrl, storageKey: image.storageKey, width: 1, height: 1, bytes: 0, mimeType: "image/png" }
                  : await uploadImage(image.dataUrl);
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const config = fitNodeSize(meta.width, meta.height);
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: position || { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), prompt: image.prompt, virtualPortraitId: image.virtualPortraitId },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertAssistantText = useCallback(
        (text: string, title?: string, position?: Position) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const node = {
                ...createCanvasNode(CanvasNodeType.Text, position ? { x: position.x + NODE_DEFAULT_SIZE[CanvasNodeType.Text].width / 2, y: position.y + NODE_DEFAULT_SIZE[CanvasNodeType.Text].height / 2 } : center, {
                    content: text,
                    status: NODE_STATUS_SUCCESS,
                }),
                title: title || text.slice(0, 32) || "Assistant Text",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [screenToCanvas, size.height, size.width],
    );

    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload, position?: Position) => {
            if (payload.kind === "text") {
                insertAssistantText(payload.content, payload.title, position);
            } else if (payload.kind === "video") {
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: payload.title,
                        position: position || { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                        width: nextSize.width,
                        height: nextSize.height,
                        metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height },
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
            } else {
                void insertAssistantImage(
                    {
                        id: `asset-${Date.now()}`,
                        prompt: payload.title,
                        dataUrl: payload.dataUrl,
                        storageKey: payload.storageKey,
                        assetId: payload.assetId,
                        assetVersionId: payload.assetVersionId,
                        virtualPortraitId: payload.virtualPortraitId,
                        mimeType: payload.mimeType,
                        width: payload.width,
                        height: payload.height,
                    },
                    position,
                );
            }
            setAssetPickerOpen(false);
        },
        [insertAssistantImage, insertAssistantText, screenToCanvas, size.height, size.width],
    );
    insertAssetAtRef.current = handleAssetInsert;

    // Memoize every callback and render function passed to CanvasNode.
    // CanvasNode uses React.memo, but new prop references would invalidate it on every render and rerender every node
    // during click, hover, or viewport changes, which is especially expensive for Markdown. These useCallback values
    // and their memoized map/handler dependencies remain stable during interaction, so unchanged nodes do not rerender.
    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeViewImage = useCallback((node: CanvasNodeData, imageId?: string) => {
        setPreviewNodeId(node.id);
        setPreviewImageId(imageId || null);
    }, []);
    const reloadNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            const versionIds = [node.metadata?.assetVersionId, ...(node.metadata?.images || []).map((image) => image.assetVersionId)].filter((id): id is string => Boolean(id));
            invalidateCloudAssetDownloadUrls(versionIds);
            try {
                const restored = (await hydrateCanvasImages([node]))[0];
                const images = restored.metadata?.images || [];
                const primaryImageId = restored.metadata?.primaryImageId || images[0]?.id;
                const content = (images.find((image) => image.id === primaryImageId) || images[0])?.content || restored.metadata?.content;
                if (!content) throw new Error(t("canvas.node.assetReloadFailed"));
                setNodes((current) => current.map((item) => (item.id === restored.id ? restored : item)));
                message.success(t("canvas.node.assetReloaded"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : t("canvas.node.assetReloadFailed"));
            }
        },
        [message, t],
    );
    const handleNodeRetry = useCallback(
        (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Text && (node.metadata?.textCount || 1) > 1) {
                void generateNodeRef.current?.(node.id, "text", node.metadata?.prompt || "");
                return;
            }
            void handleRetryNode(node);
        },
        [handleRetryNode],
    );
    const handleNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setSelectedNodeIds((current) => (current.has(nodeId) ? current : new Set([nodeId])));
        setSelectedConnectionId(null);
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);

    const renderNodePanel = useCallback(
        (panelNode: CanvasNodeData) =>
            getNodeDefinition(panelNode.type)?.Panel ? (
                renderPluginPanel(panelNode)
            ) : panelNode.type === CanvasNodeType.Config ? (
                <CanvasConfigComposer
                    nodeId={panelNode.id}
                    nodes={nodes}
                    value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    inputs={configInputsById.get(panelNode.id) || []}
                    connectedNodes={connectedNodesByNodeId.get(panelNode.id) || []}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                    onClose={() => setDialogNodeId(null)}
                    onDisconnectReference={disconnectNodeReference}
                    onStartReferenceSelection={startNodeReferenceSelection}
                />
            ) : (
                <CanvasNodePromptPanel
                    node={panelNode}
                    nodes={nodes}
                    isRunning={runningNodeId === panelNode.id}
                    mentionReferences={mentionReferencesByNodeId.get(panelNode.id) || EMPTY_REFERENCES}
                    connectedNodes={connectedNodesByNodeId.get(panelNode.id) || []}
                    connections={connections}
                    onPromptChange={handleNodePromptChange}
                    onConfigChange={handleConfigNodeChange}
                    onGenerate={handleGenerateNode}
                    onDisconnectReference={disconnectNodeReference}
                    onVideoPurposeChange={updateVideoReferencePurpose}
                    onStartReferenceSelection={startNodeReferenceSelection}
                    onConvertDepthReference={(targetNode, sourceNode) => void openDepthMotionForReference(targetNode, sourceNode)}
                    modeOverride={getNodeDefinition(panelNode.type)?.useBuiltinPanel?.mode}
                    forceAdaptiveVideoRatio={hasVideoExtensionReference(panelNode.id, nodes, connections)}
                    onImageSettingsOpenChange={(open) => {
                        setNodeImageSettingsOpen(open);
                        if (open) setToolbarNodeId(null);
                    }}
                />
            ),
        [
            configInputsById,
            connections,
            connectedNodesByNodeId,
            disconnectNodeReference,
            handleConfigNodeChange,
            handleGenerateNode,
            handleNodePromptChange,
            mentionReferencesByNodeId,
            nodes,
            openDepthMotionForReference,
            renderPluginPanel,
            runningNodeId,
            startNodeReferenceSelection,
            updateVideoReferencePurpose,
        ],
    );

    const renderNodeContentPanel = useCallback(
        (contentNode: CanvasNodeData) => (
            <CanvasConfigNodePanel
                node={contentNode}
                isRunning={runningNodeId === contentNode.id}
                inputSummary={getInputSummary(configInputsById.get(contentNode.id) || [])}
                forceAdaptiveVideoRatio={hasVideoExtensionReference(contentNode.id, nodes, connections)}
                onConfigChange={handleConfigNodeChange}
                onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                onGenerate={(nodeId) => {
                    const target = nodesRef.current.find((item) => item.id === nodeId);
                    void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                }}
            />
        ),
        [configInputsById, connections, handleConfigNodeChange, handleGenerateNode, nodes, runningNodeId],
    );

    if (!projectLoaded) return <CanvasRefreshShell />;

    return (
        <main className="flex h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.background, color: theme.node.text }}>
            {!focusMode ? (
                <CanvasSidePanel
                    projectId={projectId}
                    nodes={nodes}
                    selectedNodeIds={selectedNodeIds}
                    onFocusNode={mobileMode ? focusMobileNode : focusNode}
                    onPreviewNode={setPreviewNodeId}
                    onInsertAsset={handleAssetInsert}
                    mobile={mobileMode}
                    mobileOpen={mobilePanelOpen}
                    onMobileClose={() => setMobilePanelOpen(false)}
                />
            ) : null}
            <section className="relative min-w-0 flex-1 overflow-hidden">
                {!focusMode ? (
                    <CanvasTopBar
                        title={currentProject?.title || t("canvas.projectPage.untitledCanvas")}
                        titleDraft={titleDraft}
                        isTitleEditing={titleEditing}
                        onTitleDraftChange={setTitleDraft}
                        onStartTitleEditing={startTitleEditing}
                        onFinishTitleEditing={finishTitleEditing}
                        onCancelTitleEditing={() => setTitleEditing(false)}
                        canUndo={historyState.canUndo}
                        canRedo={historyState.canRedo}
                        onHome={() => navigate("/")}
                        onProjects={() => navigate("/canvas")}
                        onCreateProject={createAndOpenProject}
                        onDeleteProject={deleteCurrentProject}
                        canRenameProject={currentProject?.role !== "viewer"}
                        canDeleteProject={currentProject?.role === "owner"}
                        onExportProject={exportCurrentProject}
                        onImportImage={() => handleUploadRequest()}
                        onOpenPlugins={() => setPluginManagerOpen(true)}
                        onUndo={undoCanvas}
                        onRedo={redoCanvas}
                        agentOpen={agentPanelOpen}
                        compactAgentStatus={{ connected: localAgentConnected, enabled: localAgentEnabled, activity: localAgentActivity }}
                        onToggleAgent={toggleAgentPanel}
                        syncStatus={canvasPersistence.status}
                        onSyncClick={canvasPersistence.reopenMigration}
                        onSave={() => void saveCanvasNow()}
                        canSave={canvasPersistence.hasUnsavedChanges}
                        onLogoutRequest={requestLogout}
                        mobile={mobileMode}
                        mobilePanelOpen={mobilePanelOpen}
                        onToggleMobilePanel={() => setMobilePanelOpen((open) => !open)}
                    />
                ) : null}

                <InfiniteCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    tool={canvasTool}
                    touchMode={mobileMode}
                    backgroundMode={backgroundMode}
                    onViewportChange={(next) => {
                        setViewport(next);
                        setContextMenu(null);
                    }}
                    onCanvasMouseDown={(event) => {
                        if (!referencePickerNodeId) handleCanvasMouseDown(event);
                    }}
                    onCanvasDeselect={referencePickerNodeId ? undefined : deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        if (referencePickerNodeId) return;
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={preventCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    {alignmentGuides.x != null || alignmentGuides.y != null ? (
                        <svg className="pointer-events-none absolute left-0 top-0 z-[64] h-[10000px] w-[10000px] overflow-visible">
                            {alignmentGuides.x != null ? (
                                <line x1={alignmentGuides.x} x2={alignmentGuides.x} y1={-5000} y2={5000} stroke={theme.node.activeStroke} strokeWidth={1 / viewport.k} strokeDasharray={`${5 / viewport.k} ${4 / viewport.k}`} />
                            ) : null}
                            {alignmentGuides.y != null ? (
                                <line x1={-5000} x2={5000} y1={alignmentGuides.y} y2={alignmentGuides.y} stroke={theme.node.activeStroke} strokeWidth={1 / viewport.k} strokeDasharray={`${5 / viewport.k} ${4 / viewport.k}`} />
                            ) : null}
                        </svg>
                    ) : null}
                    <svg className="absolute left-0 top-0 h-[10000px] w-[10000px] overflow-visible" style={{ pointerEvents: "none", transform: "translateZ(0)", zIndex: 0 }}>
                        {connections.map((connection) => {
                            const from = nodeById.get(connection.fromNodeId);
                            const to = nodeById.get(connection.toNodeId);
                            if (!from || !to) return null;
                            if (performanceMode && !visibleNodeIds.has(from.id) && !visibleNodeIds.has(to.id)) return null;
                            const flowing = selectedConnectionId === connection.id || selectedNodeIds.has(connection.fromNodeId) || selectedNodeIds.has(connection.toNodeId);

                            return (
                                <ConnectionPath
                                    key={connection.id}
                                    connection={connection}
                                    from={from}
                                    to={to}
                                    active={flowing || relatedHighlight.connectionIds.has(connection.id)}
                                    flowing={flowing}
                                    onSelect={() => {
                                        setSelectedConnectionId(connection.id);
                                        setSelectedNodeIds(new Set());
                                        setContextMenu(null);
                                    }}
                                    onContextMenu={(event) => {
                                        setSelectedConnectionId(connection.id);
                                        setSelectedNodeIds(new Set());
                                        setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId: connection.id });
                                    }}
                                />
                            );
                        })}
                        {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} mouseWorld={mouseWorld} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                    </svg>

                    {visibleNodes.map((node) => (
                        <CanvasNode
                            key={node.id}
                            data={node}
                            scale={viewport.k}
                            isSelected={selectedNodeIds.has(node.id)}
                            isRelated={relatedHighlight.nodeIds.has(node.id)}
                            isFocusRelated={activeNodeId === node.id}
                            isConnectionTarget={connectionTargetNodeId === node.id}
                            isConnecting={Boolean(connectingParams)}
                            referenceSelectionState={!referencePickerNodeId ? undefined : node.id === referencePickerNodeId ? "target" : referenceConnectedNodeIds.has(node.id) || !isCanvasReferenceNode(node, nodes) ? "disabled" : "available"}
                            showPanel={!mobileMode && !isNodeResizing && dialogNodeId === node.id && !selectionBox && !getNodeDefinition(node.type)?.hidePanel}
                            groupChildCount={groupChildCountById.get(node.id) || 0}
                            isGroupDropTarget={dropTargetGroupId === node.id}
                            batchExpanded={expandedBatchNodeIds.has(node.id)}
                            mobileMode={mobileMode}
                            showImageInfo={showImageInfo}
                            mentionReferences={mentionReferencesByNodeId.get(node.id) || EMPTY_REFERENCES}
                            pluginHost={pluginHost}
                            registryVersion={nodeRegistryVersion}
                            renderPanel={renderNodePanel}
                            renderNodeContent={renderNodeContentPanel}
                            onMouseDown={handleNodeMouseDown}
                            onSelectCapture={handleNodeSelectCapture}
                            onMobileSelect={handleMobileNodeSelect}
                            onHoverStart={handleNodeHoverStart}
                            onHoverEnd={handleNodeHoverEnd}
                            onConnectStart={handleConnectStart}
                            onResizeStart={handleNodeResizeStart}
                            onResize={handleNodeResize}
                            onResizeEnd={handleNodeResizeEnd}
                            onContentChange={handleNodeContentChange}
                            onTitleChange={handleNodeTitleChange}
                            onToggleBatch={toggleBatchExpanded}
                            onSetBatchPrimary={setBatchPrimary}
                            onDuplicateBatchImage={duplicateBatchImage}
                            onDownloadBatchImage={downloadBatchImage}
                            onRetryBatchImage={retryBatchImage}
                            onDeleteBatchImage={deleteBatchImage}
                            onRetry={handleNodeRetry}
                            onReloadAsset={reloadNodeAsset}
                            onViewImage={handleNodeViewImage}
                            onSelectReference={selectNodeReference}
                            onCancelReferenceSelection={exitNodeReferenceSelection}
                            onContextMenu={handleNodeContextMenu}
                        />
                    ))}

                    {referencePickerNodeId ? (
                        <button
                            type="button"
                            className="absolute left-1/2 top-4 z-[90] -translate-x-1/2 rounded-full border px-4 py-2 text-sm font-medium shadow-lg backdrop-blur"
                            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }}
                            onClick={exitNodeReferenceSelection}
                        >
                            {t("canvas.references.selectingHint")}
                        </button>
                    ) : null}

                    {selectionBox ? (
                        <svg
                            className="pointer-events-none absolute z-[100] overflow-visible"
                            style={{
                                left: Math.min(selectionBox.startWorldX, selectionBox.currentWorldX),
                                top: Math.min(selectionBox.startWorldY, selectionBox.currentWorldY),
                                width: Math.abs(selectionBox.currentWorldX - selectionBox.startWorldX),
                                height: Math.abs(selectionBox.currentWorldY - selectionBox.startWorldY),
                            }}
                        >
                            <rect width="100%" height="100%" fill={theme.canvas.selectionFill} stroke={theme.canvas.selectionStroke} strokeOpacity={0.55} strokeWidth={1 / viewport.k} strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`} />
                        </svg>
                    ) : null}
                    {pendingConnectionCreate ? <ConnectionCreateMenu pending={pendingConnectionCreate} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                <CanvasNodeHoverToolbar
                    node={isNodeDragging || isNodeResizing || nodeImageSettingsOpen || expandedBatchNodeIds.has(toolbarNode?.id || "") ? null : toolbarNode}
                    viewport={viewport}
                    mobile={mobileMode}
                    extraTools={toolbarNode ? buildNodeToolbarItems(toolbarNode) : undefined}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onCameraMotion={(node) => setCameraMotionSourceNodeId(node.id)}
                    onMaskEdit={(node) => setMaskEditNodeId(node.id)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => setSuperResolveNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onViewImage={handleNodeViewImage}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                    onUngroup={(node) => ungroupSelection(new Set([node.id]))}
                />

                {mobileMode && dialogNode && !getNodeDefinition(dialogNode.type)?.hidePanel ? (
                    <div
                        className="absolute inset-x-2 bottom-2 top-14 z-[90] flex min-h-0 flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl"
                        style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                        data-canvas-no-zoom
                    >
                        <div className="flex h-12 shrink-0 items-center justify-between border-b px-4" style={{ borderColor: theme.toolbar.border }}>
                            <span className="min-w-0 truncate text-sm font-semibold">{dialogNode.title}</span>
                            <Button type="text" shape="circle" icon={<X className="size-4" />} aria-label="关闭节点编辑" onClick={() => setDialogNodeId(null)} />
                        </div>
                        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-2">{renderNodePanel(dialogNode)}</div>
                    </div>
                ) : null}

                {hasMultipleSelectedNodes && !selectionBox ? (
                    <CanvasSelectionToolbar
                        nodes={selectedNodes}
                        viewport={viewport}
                        showToolbar={!isNodeDragging && !isNodeResizing}
                        canGroup={canGroupSelection}
                        canUngroup={canUngroupSelection}
                        onGroup={groupSelection}
                        onUngroup={ungroupSelection}
                        onAlign={alignSelection}
                        onDistribute={distributeSelection}
                        onToggleLock={toggleSelectedLocks}
                    />
                ) : null}

                {!mobileMode ? (
                    <CanvasInspector
                        node={inspectorNode}
                        connection={inspectorConnection}
                        fromNode={inspectorConnection ? nodeById.get(inspectorConnection.fromNodeId) : undefined}
                        toNode={inspectorConnection ? nodeById.get(inspectorConnection.toNodeId) : undefined}
                        references={inspectorReferences}
                        onUpdateNode={handleInspectorNodeUpdate}
                        onUpdateMetadata={handleInspectorMetadataUpdate}
                        onToggleLock={toggleNodeLock}
                        onOpenVersion={setInfoNodeId}
                        onUpdateConnectionRole={updateConnectionRole}
                        onReconnect={reconnectConnection}
                        onDeleteConnection={deleteConnection}
                    />
                ) : null}

                {mobileMode ? (
                    <CanvasMobileToolbar
                        canUndo={historyState.canUndo}
                        canRedo={historyState.canRedo}
                        hasSelection={selectedNodeIds.size > 0}
                        onUndo={undoCanvas}
                        onRedo={redoCanvas}
                        onAddText={() => createNode(CanvasNodeType.Text)}
                        onAddImage={() => createNode(CanvasNodeType.Image)}
                        onAddVideo={() => createNode(CanvasNodeType.Video)}
                        onUpload={() => handleUploadRequest()}
                        onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    />
                ) : (
                    <CanvasToolbar
                        selectedCount={selectedNodeIds.size}
                        canvasTool={canvasTool}
                        canUndo={historyState.canUndo}
                        canRedo={historyState.canRedo}
                        backgroundMode={backgroundMode}
                        showImageInfo={showImageInfo}
                        focusMode={focusMode}
                        performanceMode={performanceMode}
                        onAddImage={() => createNode(CanvasNodeType.Image)}
                        onAddVideo={() => createNode(CanvasNodeType.Video)}
                        onAddAudio={() => createNode(CanvasNodeType.Audio)}
                        onAddText={() => createNode(CanvasNodeType.Text)}
                        onAddConfig={() => createNode(CanvasNodeType.Config)}
                        onAddGroup={() => createNode(CanvasNodeType.Group)}
                        onAddExtensionNode={(type) => createNode(type)}
                        onUndo={undoCanvas}
                        onRedo={redoCanvas}
                        onUpload={() => handleUploadRequest()}
                        onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                        onClear={() => setClearConfirmOpen(true)}
                        onCanvasToolChange={setCanvasTool}
                        onBackgroundModeChange={setBackgroundMode}
                        onShowImageInfoChange={setShowImageInfo}
                        onAutoLayout={autoLayout}
                        onToggleFocusMode={() => setFocusMode((value) => !value)}
                        onTogglePerformanceMode={() => setPerformanceMode((value) => !value)}
                        onCreateDramaTemplate={createDramaTemplate}
                        onRunDrama={(scope) => void runDramaWorkflow(scope)}
                        dramaRunning={dramaRunning}
                        hasDramaNodes={nodes.some((node) => Boolean(node.workflowKind))}
                        onRestoreSnapshot={async version => { if (!(await saveCanvasBeforeGeneration())) throw new Error("当前画布尚未保存，未执行历史恢复"); await canvasPersistence.restoreSnapshot(version); }}
                    />
                )}

                {!mobileMode && isMiniMapOpen ? <Minimap nodes={nodes} viewport={viewport} viewportSize={size} onViewportChange={setViewport} /> : null}

                {!mobileMode ? <CanvasZoomControls scale={viewport.k} onScaleChange={setZoomScale} onReset={resetViewport} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} /> : null}

                {contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        canCaptureVideoFrame={contextMenuNode?.type === CanvasNodeType.Video && Boolean(contextMenuNode.metadata?.content)}
                        canGroup={contextMenu.type === "node" && canGroupSelection}
                        canUngroup={contextMenu.type === "node" && canUngroupSelection}
                        onClose={() => setContextMenu(null)}
                        onCaptureVideoFrame={(position) => {
                            if (contextMenu.type !== "node") return;
                            void captureVideoNodeFrame(contextMenu.nodeId, position);
                        }}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onGroup={groupSelection}
                        onUngroup={ungroupSelection}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(new Set([contextMenu.nodeId]));
                            } else {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                <DepthMotionDialog open={Boolean(depthMotionContext)} sourceFile={depthMotionContext?.sourceFile} onCancel={() => setDepthMotionContext(null)} onComplete={addCanvasDepthReference} />
                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />
                <CanvasPluginManagerModal open={pluginManagerOpen} onClose={() => setPluginManagerOpen(false)} />

                <Modal
                    title="画布尚未保存"
                    open={navigationBlocker.state === "blocked"}
                    centered
                    closable={false}
                    maskClosable={false}
                    footer={
                        <>
                            <Button onClick={() => navigationBlocker.state === "blocked" && navigationBlocker.reset()}>取消</Button>
                            <Button
                                onClick={() => {
                                    if (navigationBlocker.state !== "blocked") return;
                                    flushSync(discardLocalCanvasChanges);
                                    navigationBlocker.proceed();
                                }}
                            >
                                不保存
                            </Button>
                            <Button
                                type="primary"
                                loading={savingBeforeLeave}
                                onClick={() => {
                                    setSavingBeforeLeave(true);
                                    void canvasPersistence.saveNow().then((saved) => {
                                        setSavingBeforeLeave(false);
                                        if (saved && navigationBlocker.state === "blocked") navigationBlocker.proceed();
                                        else if (!saved) message.error("画布保存失败，已留在当前页面");
                                    });
                                }}
                            >
                                保存并离开
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-70">当前画布有尚未保存的修改。保存后再离开，还是放弃这些修改？</p>
                </Modal>

                <Modal
                    title="保存后退出登录？"
                    open={logoutPending}
                    centered
                    closable={false}
                    maskClosable={false}
                    footer={
                        <>
                            <Button onClick={() => setLogoutPending(false)}>取消</Button>
                            <Button
                                onClick={() => {
                                    discardLocalCanvasChanges();
                                    setLogoutPending(false);
                                    void finishLogout();
                                }}
                            >
                                不保存
                            </Button>
                            <Button
                                type="primary"
                                loading={savingBeforeLeave || canvasPersistence.status === "saving"}
                                onClick={() => {
                                    if (canvasPersistence.status === "synced") {
                                        void finishLogout();
                                        return;
                                    }
                                    setSavingBeforeLeave(true);
                                    void canvasPersistence.saveNow().then((saved) => {
                                        setSavingBeforeLeave(false);
                                        if (saved) void finishLogout();
                                        else message.error("画布保存失败，尚未退出登录");
                                    });
                                }}
                            >
                                保存并退出
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-70">当前画布有尚未保存的修改。保存完成后再退出账号，还是放弃这些修改？</p>
                </Modal>

                <Modal
                    title="发现本机旧画布"
                    open={Boolean(canvasPersistence.migrationDraft)}
                    centered
                    closable={false}
                    maskClosable={false}
                    okText="上传画布结构"
                    cancelText="暂不迁移"
                    onOk={() => void canvasPersistence.confirmMigration()}
                    onCancel={canvasPersistence.dismissMigration}
                >
                    <p className="text-sm opacity-70">可将当前节点、连线和视图上传到账号云端。图片和视频文件、API Key、代理及 WebDAV 凭据不会上传，本机原数据会继续保留。</p>
                </Modal>

                <Modal
                    title="画布版本冲突"
                    open={Boolean(canvasPersistence.conflictDraft)}
                    centered
                    closable={false}
                    maskClosable={false}
                    footer={
                        <>
                            <Button onClick={() => void canvasPersistence.resolveConflict("cloud")}>载入云端版本</Button>
                            <Button type="primary" onClick={() => void canvasPersistence.resolveConflict("local")}>
                                保留本地版本
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-70">另一个页面已更新该画布。请选择载入云端内容，或明确用当前本地内容创建一个新版本。</p>
                </Modal>

                {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open={Boolean(cropNode)} onClose={() => setCropNodeId(null)} onConfirm={(crop) => void cropImageNode(cropNode!, crop)} /> : null}

                {maskEditNode?.metadata?.content ? (
                    <CanvasNodeMaskEditDialog dataUrl={maskEditNode.metadata.content} open={Boolean(maskEditNode)} onClose={() => setMaskEditNodeId(null)} onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)} />
                ) : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => void splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? (
                    <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)} />
                ) : null}

                <Modal title={t("canvas.projectPage.superResolve")} open={Boolean(superResolveNode?.metadata?.content)} centered footer={null} onCancel={() => setSuperResolveNodeId(null)}>
                    <div className="py-8 text-center text-base font-medium">{t("canvas.projectPage.notImplemented")}</div>
                </Modal>

                {angleNode?.metadata?.content ? <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} open={Boolean(angleNode)} onClose={() => setAngleNodeId(null)} onConfirm={(params) => void generateAngleNode(angleNode!, params)} /> : null}

                {cameraMotionSourceNode?.metadata?.content ? (
                    <CameraMotionEditor
                        open={Boolean(cameraMotionSourceNode)}
                        sourceImageNodeId={cameraMotionSourceNode.id}
                        imageUrl={cameraMotionSourceNode.metadata.content}
                        storageKey={cameraMotionSourceNode.metadata.storageKey}
                        assetVersionId={cameraMotionSourceNode.metadata.assetVersionId}
                        initialValue={cameraMotionNode?.metadata?.cameraMotion}
                        onClose={() => setCameraMotionSourceNodeId(null)}
                        onConfirm={saveCameraMotion}
                    />
                ) : null}

                <Modal
                    title={t("canvas.projectPage.imageDetails")}
                    open={Boolean(previewContent)}
                    centered
                    onCancel={() => setPreviewNodeId(null)}
                    footer={null}
                    width="auto"
                    styles={{ body: { padding: 0, display: "flex", justifyContent: "center", alignItems: "center", maxHeight: "80vh" } }}
                >
                    {previewContent ? <img src={previewContent} alt={previewNode?.title || t("assets.kinds.image")} style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }} /> : null}
                </Modal>

                <Modal
                    title={t("canvas.projectPage.clearTitle")}
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>{t("common.cancel")}</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                {t("canvas.projectPage.clear")}
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">{t("canvas.projectPage.clearDescription")}</p>
                </Modal>

                <AssetPickerModal open={assetPickerOpen} onInsert={handleAssetInsert} onClose={() => setAssetPickerOpen(false)} />
            </section>
        </main>
    );
}
