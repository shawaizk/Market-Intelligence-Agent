# Use the official Apify base image with Node.js 22.
FROM apify/actor-node:22

# Copy package files and install production dependencies.
# Done separately from the source copy to leverage Docker layer caching.
COPY package*.json ./
RUN npm --quiet set progress=false \
    && npm install --omit=dev --no-optional \
    && echo "Installed NPM packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version

# Copy the rest of the source code.
COPY . ./

# Run the Actor.
CMD ["npm", "start", "--silent"]
