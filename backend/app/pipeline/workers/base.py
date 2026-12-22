import asyncio
import logging
from typing import Awaitable, Callable, Optional

from app.configs.kafka.config import create_kafka_consumer

logger = logging.getLogger(__name__)

MAX_RECONNECT_DELAY = 60


async def run_worker(
    name: str,
    topic: str,
    group_id: str,
    handler: Callable[[dict], Awaitable[None]],
    stop_event: Optional[asyncio.Event] = None,
) -> None:
    """
    Consumer loop shared by all pipeline stages.

    - Reconnects with backoff when Kafka is down, at startup or later.
    - Commits each message after it was handled, so a crash redelivers it.
      Handlers are idempotent, which makes redelivery safe.
    """
    delay = 2
    while stop_event is None or not stop_event.is_set():
        consumer = None
        try:
            consumer = create_kafka_consumer(topic=topic, group_id=group_id)
            await consumer.start()
            logger.info("%s started on topic [%s]", name, topic)
            delay = 2
            while stop_event is None or not stop_event.is_set():
                batches = await consumer.getmany(timeout_ms=1000, max_records=5)
                for partition, messages in batches.items():
                    for message in messages:
                        await handler(message.value)
                        await consumer.commit({partition: message.offset + 1})
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.warning("%s lost Kafka or failed (%s). Retrying in %ds.", name, e, delay)
            await asyncio.sleep(delay)
            delay = min(delay * 2, MAX_RECONNECT_DELAY)
        finally:
            if consumer is not None:
                try:
                    await consumer.stop()
                except Exception as e:
                    logger.debug("%s: error while closing the consumer: %s", name, e)
