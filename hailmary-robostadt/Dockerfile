# Robo-Stadt: fertig gebündelter Server (app/server.js) plus Browser-Seite (app/public).
# Umbrel übernimmt bei Updates nur docker-compose.yml und umbrel-app.yml, darum steckt
# der Code im Image. Die Welt liegt im gemounteten Ordner /data.
FROM mirror.gcr.io/library/node:22-alpine
WORKDIR /app
COPY app/ /app/
ENV PORT=3800 DATA_DIR=/data NODE_ENV=production
EXPOSE 3800
CMD ["node", "server.js"]
