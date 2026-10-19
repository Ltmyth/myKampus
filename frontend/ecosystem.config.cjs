module.exports = {
  apps: [
    {
      name: "mykampus-frontend",
      cwd: "/var/www/myKampus/frontend",
      script: ".next/standalone/server.js",
<<<<<<< HEAD
      instances: "max",
=======
      instances: "max",       // Spawn 1 worker per CPU core
>>>>>>> v1_ft
      exec_mode: "cluster",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOSTNAME: "127.0.0.1"
      },
      max_memory_restart: "1G",
      listen_timeout: 10000,
      kill_timeout: 5000,
      exp_backoff_restart_delay: 100
    }
  ]
};
