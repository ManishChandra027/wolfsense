# Only the Docker bridge gateway carrying the dedicated host's loopback traffic.
set_real_ip_from 172.30.51.1;
real_ip_header X-Forwarded-For;
real_ip_recursive off;
set $wolf_scheme https;
