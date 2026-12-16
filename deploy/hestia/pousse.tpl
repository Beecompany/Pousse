#=========================================================================#
# Pousse (Docker) derrière HestiaCP, HTTP : redirige vers HTTPS si forcé.  #
# Installé par deploy/install.sh ; le port __POUSSE_PORT__ est celui de   #
# l'instance (WEB_PORT dans .env).                                        #
#=========================================================================#

server {
	listen      %ip%:%proxy_port%;
	server_name %domain_idn% %alias_idn%;
	error_log   /var/log/nginx/domains/%domain%.error.log error;

	include %home%/%user%/conf/web/%domain%/nginx.forcessl.conf*;

	location / {
		proxy_pass http://127.0.0.1:__POUSSE_PORT__;
		proxy_set_header Host $host;
		proxy_set_header X-Real-IP $remote_addr;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto $scheme;
		client_max_body_size 10m;
	}

	include %home%/%user%/conf/web/%domain%/nginx.conf_*;
}
