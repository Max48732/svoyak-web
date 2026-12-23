FROM nginx:alpine

# Статическая веб-версия «Своей игры»
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html style.css app.js engine.js bank.js /usr/share/nginx/html/
COPY media /usr/share/nginx/html/media

EXPOSE 80
