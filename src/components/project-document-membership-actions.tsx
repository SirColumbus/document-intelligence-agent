"use client";

import { useEffect, useRef, useState } from "react";
import { EllipsisVertical, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import type { RemoveProjectDocumentResponse } from "@/types/api";

type ProjectDocumentMembershipActionsProps = {
  documentId: string;
  documentName: string;
  projectId: string;
};

function isRemoveProjectDocumentResponse(value: unknown): value is RemoveProjectDocumentResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<RemoveProjectDocumentResponse>;
  return (
    typeof candidate.membershipId === "string" &&
    typeof candidate.projectId === "string" &&
    typeof candidate.documentId === "string" &&
    candidate.removed === true
  );
}

export function ProjectDocumentMembershipActions({
  documentId,
  documentName,
  projectId
}: ProjectDocumentMembershipActionsProps): JSX.Element {
  const router = useRouter();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);

  useEffect(() => {
    if (!menuOpen) {
      return undefined;
    }

    function closeOnOutsidePointer(event: PointerEvent): void {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }

      setMenuOpen(false);
    }

    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  function openConfirmDialog(): void {
    setMenuOpen(false);
    setConfirmOpen(true);
  }

  async function removeFromProject(): Promise<void> {
    setIsRemoving(true);

    try {
      const response = await fetch(`/api/projects/${projectId}/documents`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ documentId })
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<RemoveProjectDocumentResponse>(payload, isRemoveProjectDocumentResponse)) {
        toast.success("Document removed from project.");
        setConfirmOpen(false);
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not remove document from project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove document from project.");
    } finally {
      setIsRemoving(false);
    }
  }

  return (
    <>
      <div ref={menuRef} className="relative justify-self-end">
        <button
          type="button"
          aria-label={`Open actions for ${documentName}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((current) => !current)}
          className={[
            "inline-flex h-8 w-8 items-center justify-center rounded-md text-[#111] transition hover:bg-[#e7e7e4] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777] group-hover:opacity-100 group-focus-within:opacity-100",
            menuOpen ? "opacity-100" : "opacity-0"
          ].join(" ")}
        >
          <EllipsisVertical className="h-5 w-5" aria-hidden="true" />
        </button>

        {menuOpen ? (
          <div
            role="menu"
            aria-label={`Actions for ${documentName}`}
            className="absolute right-0 top-9 z-30 min-w-[190px] rounded-[10px] border border-[#e2e2e2] bg-white p-1 shadow-[0_2px_8px_rgba(0,0,0,0.16)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={openConfirmDialog}
              className="flex h-9 w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-sm text-[#9f2d2d] hover:bg-[#fff4f4] focus:bg-[#fff4f4] focus:outline-none"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Remove from project
            </button>
          </div>
        ) : null}
      </div>

      {confirmOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/35 px-4 py-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-project-document-title"
            className="w-full max-w-[420px] rounded-[11px] border border-[#eeeeee] bg-white px-6 py-5 text-left shadow-[0_18px_28px_rgba(0,0,0,0.16)]"
          >
            <h2 id="remove-project-document-title" className="text-[24px] font-semibold leading-7 tracking-[-0.02em] text-[#171717]">
              Remove source
            </h2>
            <p className="mt-2 text-[14px] leading-5 text-[#555]">
              Remove {documentName} from this project? The document stays in your library.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => setConfirmOpen(false)}
                className="h-8 rounded-[7px] border border-[#dddddd] bg-white px-3 text-[15px] font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition hover:bg-[#f7f7f7] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => void removeFromProject()}
                className="h-8 rounded-[7px] bg-[#d23b3b] px-4 text-[15px] font-normal text-white transition hover:bg-[#bd3030] focus:outline-none focus:ring-2 focus:ring-[#d23b3b]/30 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {isRemoving ? "Removing" : "Remove"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
