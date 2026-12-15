ARG CONTROL_PLANE_IMAGE
FROM ${CONTROL_PLANE_IMAGE}

COPY replay/requirements-runtime.txt /opt/rq1/requirements.txt
RUN python -m pip install --no-cache-dir -r /opt/rq1/requirements.txt
COPY replay /opt/rq1/replay
COPY models/dataset_snapshot.py /opt/rq1/models/dataset_snapshot.py
RUN mkdir -p /opt/rq1/services/control-plane/src && \
    ln -s /app/src/ct_statistics.py /opt/rq1/services/control-plane/src/ct_statistics.py
ENV PYTHONPATH=/app/src:/opt/rq1
RUN python -m replay.ct_evaluator --help > /dev/null
