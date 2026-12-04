import {EmbedComponent} from '@pulchra/standard-library/embeds';

@EmbedComponent({baseUrl: import.meta.url, selector: 'role-options',
  templateUrl: './role-options.embed.html', styleUrl: './role-options.embed.css'})
export class RoleOptionsEmbed {
  options: string[] = [];
}
