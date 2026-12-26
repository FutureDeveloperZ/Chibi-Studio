import { zipSync, type Zippable } from "fflate";
import type { ExportWorkerReply, PngWorkerMessage } from "../export/exportSpec";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const DETERMINISTIC_MTIME = new Date(Date.UTC(2000, 0, 1, 0, 0, 0));

let files: Zippable = {};
let count = 0;

function reply(message: ExportWorkerReply, transfer: Transferable[] = []): void {
	workerScope.postMessage(message, { transfer });
}

workerScope.onmessage = ({ data }: MessageEvent<PngWorkerMessage>) => {
	try {
		if (data.type === "frame") {
			count++;
			const padWidth = Math.max(4, String(Math.max(1, data.total)).length);
			const filename = `frame_${String(count).padStart(padWidth, "0")}.png`;
			files[filename] = data.png;
			reply({ type: "ready" });
		} else if (data.type === "finish" && count > 0) {
			// PNG frames are already DEFLATE-compressed; store-only ZIP (level 0) is fast
			// and deterministic mtime makes repeated exports byte-identical.
			const bytes = zipSync(files, { level: 0, mtime: DETERMINISTIC_MTIME });
			files = {};
			count = 0;
			reply({ type: "done", bytes }, [bytes.buffer]);
		} else if (data.type === "cancel") {
			files = {};
			count = 0;
			workerScope.close();
		} else {
			throw new Error("Invalid PNG sequence worker message.");
		}
	} catch (err) {
		files = {};
		count = 0;
		reply({
			type: "error",
			message: err instanceof Error ? err.message : "PNG ZIP packaging failed.",
		});
	}
};
