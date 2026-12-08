import type { Dispose } from "./dispose";
import type { EventOfType, EventType, PolluxEvent } from "./events";

export type EventHandler<T extends EventType> = (event: EventOfType<T>) => void;

export interface EventBus {
  on<T extends EventType>(type: T, handler: EventHandler<T>): Dispose;
  emit(event: PolluxEvent): void;
}

export interface EventBusOptions {
  /**
   * Receives anything a handler throws. Handlers include user Lua, so one faulty subscriber
   * must not stop the others from seeing the event.
   */
  onError: (error: unknown, event: PolluxEvent) => void;
}

interface Subscription {
  handler: (event: PolluxEvent) => void;
}

export function createEventBus({ onError }: EventBusOptions): EventBus {
  const subscriptions = new Map<EventType, Set<Subscription>>();

  return {
    on(type, handler) {
      let forType = subscriptions.get(type);
      if (!forType) {
        forType = new Set();
        subscriptions.set(type, forType);
      }
      // A fresh wrapper per call, so subscribing the same function twice gives two
      // independent subscriptions that are disposed separately.
      const subscription: Subscription = { handler: handler as (event: PolluxEvent) => void };
      forType.add(subscription);
      return () => {
        forType.delete(subscription);
      };
    },

    emit(event) {
      const forType = subscriptions.get(event.type);
      if (!forType) return;
      // Iterate over a snapshot so handlers added during dispatch wait for the next event,
      // and check membership so a handler disposed during dispatch is not called afterwards.
      for (const subscription of [...forType]) {
        if (!forType.has(subscription)) continue;
        try {
          subscription.handler(event);
        } catch (error) {
          onError(error, event);
        }
      }
    },
  };
}
