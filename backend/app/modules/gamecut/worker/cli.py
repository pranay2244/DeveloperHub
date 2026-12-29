from __future__ import annotations

import argparse
import logging
import signal
from collections.abc import Sequence

from app.core.config import Settings, get_settings
from app.db.session import create_db_engine, create_session_factory
from app.modules.gamecut.worker.runner import GameCutWorker


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.modules.gamecut.worker",
        description="Run the standalone GameCut background job worker.",
    )
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=None,
        help="Seconds between poll cycles (defaults to WORKER_POLL_INTERVAL_SECONDS).",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=None,
        help="Maximum jobs to claim per cycle (defaults to WORKER_BATCH_SIZE).",
    )
    parser.add_argument(
        "--worker-id",
        type=str,
        default=None,
        help="Explicit worker identifier (defaults to WORKER_ID or <hostname>-<pid>).",
    )
    parser.add_argument(
        "--stale-timeout",
        type=float,
        default=None,
        help="Seconds before a running job is recovered as stale (defaults to WORKER_STALE_JOB_TIMEOUT_SECONDS).",
    )
    parser.add_argument(
        "--command-timeout",
        type=float,
        default=None,
        help="Timeout in seconds for ffprobe/ffmpeg commands (defaults to WORKER_COMMAND_TIMEOUT_SECONDS).",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Run a single recovery/claim/execute cycle and exit.",
    )
    parser.add_argument(
        "--log-level",
        type=str,
        default="INFO",
        choices=("DEBUG", "INFO", "WARNING", "ERROR"),
        help="Worker logging verbosity.",
    )
    return parser


def main(argv: Sequence[str] | None = None, *, settings: Settings | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=getattr(logging, args.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )

    cfg = settings or get_settings()
    engine = create_db_engine(cfg)
    session_factory = create_session_factory(engine)
    worker = GameCutWorker(
        session_factory,
        cfg,
        worker_id=args.worker_id,
        poll_interval_seconds=args.poll_interval,
        batch_size=args.batch_size,
        stale_job_timeout_seconds=args.stale_timeout,
        command_timeout_seconds=args.command_timeout,
    )

    def _handle_signal(_signum: int, _frame: object) -> None:
        logging.getLogger(__name__).info("Shutdown signal received; stopping after current job.")
        worker.request_stop()

    previous_sigint = signal.signal(signal.SIGINT, _handle_signal)
    previous_sigterm = signal.signal(signal.SIGTERM, _handle_signal)
    try:
        if args.once:
            worker.run_once()
        else:
            worker.run_forever()
    finally:
        signal.signal(signal.SIGINT, previous_sigint)
        signal.signal(signal.SIGTERM, previous_sigterm)
        engine.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
