FROM node:22.23.5-slim

# Keep the Pi version fixed so our checks refer to one platform.
RUN npm install --global --ignore-scripts --fetch-retries=0 --fetch-timeout=30000 @earendil-works/pi-coding-agent@1.8.0

USER node
WORKDIR /workspace
ENTRYPOINT ["pi"]
