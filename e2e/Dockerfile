FROM php:8.5-apache

# Install gd and pdo_mysql extensions
RUN apt-get update && apt-get install -y \
    libpng-dev \
    libjpeg-dev \
    libfreetype6-dev \
    && docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install -j$(nproc) gd pdo_mysql \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Enable apache modules
RUN a2enmod rewrite headers

# Update Apache DocumentRoot to point to /var/www/html/public
ENV APACHE_DOCUMENT_ROOT /var/www/html/public
RUN sed -ri -e 's!/var/www/html!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/sites-available/*.conf
RUN sed -ri -e 's!/var/www/html!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/apache2.conf

# Reconfigure Apache to listen on port 8081
RUN sed -i 's/Listen 80/Listen 8081/' /etc/apache2/ports.conf
RUN sed -i 's/<VirtualHost \*:80>/<VirtualHost \*:8081>/' /etc/apache2/sites-available/000-default.conf

# Allow public/.htaccess rules (rewrites, headers) in E2E parity with production
RUN printf '<Directory /var/www/html/public>\n    AllowOverride All\n</Directory>\n' \
    > /etc/apache2/conf-available/geodashing-override.conf \
    && a2enconf geodashing-override
