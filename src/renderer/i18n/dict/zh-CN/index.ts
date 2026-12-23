import workspace from './workspace';
import plugins from './plugins';
import skills from './skills';
import assets from './assets';
import projectConnection from './project-connection';

export default { ...workspace, ...plugins, ...skills, ...assets, ...projectConnection };
