export const mapHub: string;
export function mapGroup(key: string): string;
export function mapVariants(key: string): string[];
export function initMapCodes(): Promise<void>;
export function onMapCodesChanged(listener: () => void): () => void;
export function mapCodeLabel(key: string | null | undefined, fallback: string, registry?: Record<string, string>): string;
export function fetchMapCodes(): Promise<Record<string, string>>;
export function codeKeys(query: string): string[];
export function rememberMapCode(shared: {code:string; mapHash?:string; map:{map_surface:string}}): Promise<void>;
