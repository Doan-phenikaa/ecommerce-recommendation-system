"""HTTP liveness only: no database, model loading or inference in T05."""

from fastapi import FastAPI

from marketnest_recs import __version__
from marketnest_recs.config import Settings


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings if settings is not None else Settings.from_environment()
    application = FastAPI(title="MarketNest Recommendation V2", version=__version__)
    application.state.settings = settings

    @application.get("/health")
    def health() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "marketnest-recommendation-v2",
            "version": __version__,
        }

    return application


app = create_app()
