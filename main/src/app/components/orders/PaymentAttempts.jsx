"use client";

import { motion } from "framer-motion";
import { Check, ChevronDown, ChevronUp, Copy, CreditCard } from "lucide-react";
import { useState } from "react";

import OrderStatus from "./OrderStatus";

const dateOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
};

function formatAttemptTime(attempt) {
  const time = attempt.createdAt || attempt.authorizedAt || attempt.capturedAt;
  if (!time) return "—";
  return new Date(time).toLocaleString("en-IN", dateOptions);
}

function AttemptRow({ attempt }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!attempt.gatewayPaymentId) return;
    try {
      await navigator.clipboard.writeText(attempt.gatewayPaymentId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy gateway payment ID: ", err);
    }
  };

  const hasError = attempt.status === "FAILED" || attempt.failureDescription || attempt.failureCode;

  return (
    <div className="px-4 py-3 sm:px-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-500 dark:text-zinc-400">
          <span>{formatAttemptTime(attempt)}</span>

          <span className="font-medium text-zinc-900 dark:text-white">
            ₹{attempt.amount}
          </span>
        </div>

        <OrderStatus type="attempt" status={attempt.status} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
        <span className="flex items-center gap-1.5">
          Gateway Payment ID:
          {attempt.gatewayPaymentId ? (
            <span className="flex items-center gap-1 font-mono text-zinc-700 dark:text-zinc-300">
              {attempt.gatewayPaymentId}
              <button
                type="button"
                onClick={handleCopy}
                className="rounded p-0.5 text-zinc-400 transition-colors hover:text-zinc-600 dark:hover:text-zinc-300"
                title="Copy Gateway Payment ID"
              >
                {copied ? (
                  <Check size={13} className="text-emerald-500" />
                ) : (
                  <Copy size={13} />
                )}
              </button>
            </span>
          ) : (
            <span className="text-zinc-400">—</span>
          )}
        </span>

        {hasError && (
          <span className="text-red-600 dark:text-red-400">
            {attempt.failureDescription || attempt.failureCode}
            {attempt.failureDescription && attempt.failureCode
              ? ` (${attempt.failureCode})`
              : ""}
          </span>
        )}
      </div>
    </div>
  );
}

export default function PaymentAttempts({ attempts = [] }) {
  const [isOpen, setIsOpen] = useState(false);

  if (!attempts?.length) {
    return null;
  }

  return (
    <div className="border-t border-zinc-300 dark:border-zinc-700">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900/60 sm:px-5"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          <CreditCard size={16} />

          <span>
            Payment attempts
            <span className="ml-1 text-zinc-400 dark:text-zinc-500">
              ({attempts.length})
            </span>
          </span>
        </div>

        {isOpen ? (
          <ChevronUp size={18} className="text-zinc-400" />
        ) : (
          <ChevronDown size={18} className="text-zinc-400" />
        )}
      </button>

      <motion.div
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: isOpen ? "auto" : 0, opacity: isOpen ? 1 : 0 }}
        transition={{ duration: 0.3 }}
        className="divide-y divide-zinc-100 overflow-hidden dark:divide-zinc-800"
      >
        {attempts.map((attempt) => (
          <AttemptRow key={attempt.id} attempt={attempt} />
        ))}
      </motion.div>
    </div>
  );
}
